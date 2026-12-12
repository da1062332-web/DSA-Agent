// apps/api/src/modules/integrations/providers/lender-rest-adapter.ts
// Module 28: Integration Management (MOD-INT) — the lender REST adapter (P4-11): LENDER.CASE_STATUS pushes a submitted case to a lender's partner
// API and reads a case's status back. One adapter serves every lender whose API follows the shape below; a lender whose API differs gets its own
// file like this one, not a change to this one. The format is below; the rest of the code knows none of it.
//
// Data handling. The package is the ZIP of the documents of the FROZEN submission package, sent only to the endpoint of the lender the case
// belongs to. The credential (`apiKey`) goes in one header, never in a URL, a log or an error. No message built here contains what was sent: a
// failure carries a fixed word, and the registry's call log redacts any key containing "token", "secret" or "apikey".
//
// ── ASSUMED VENDOR CONTRACT (invented to be reasonable, NOT read from a lender's API document: none has been supplied yet) ────────────────────
//   push     POST {apiEndpoint}/v1/cases     headers: Authorization: Bearer <apiKey>, Idempotency-Key: push-<caseReference>-<attemptNo>
//            body {"caseReference","attemptNo","productCategory","package":{"fileName","sha256","contentBase64"}}
//            answer 200 or 201: {"reference": "<the lender's reference>", "status": "<the lender's word>"}.
//            409 (the case is already there): the same body, with the existing reference, counts as accepted.
//            400 or 422: the lender refuses this case. 401 or 403: the credential is not accepted. 413: too large. 429: rate limit. 5xx: unavailable.
//   status   GET  {apiEndpoint}/v1/cases/{reference}   same Authorization header
//            answer 200: {"reference","status","reason"?,"query"?: {"text","dueDate"?}}. 404: the lender has no such case.
//   health   GET  {apiEndpoint}/v1/health              200 when it is up.
//   webhook  the lender POSTs {"reference","status","reason"?,"query"?} to our public path with  X-Lender-Timestamp (epoch seconds),
//            X-Lender-Event-Id and X-Lender-Signature = v1=HMAC-SHA256(<the connection's apiSecret>, "<timestamp>.<raw body>") in hex.
//   To confirm with the first lender: every path, header and field name above; whether the package is sent inline or fetched from a link; whether
//   a push is idempotent on the key (a retry after a timeout must not create a second case).
// A push that times out is retried by the job queue with the same Idempotency-Key. The adapter itself never repeats a call.
import {
  LENDER_API_CAPABILITY,
  type AdapterExecutionMetadata,
  type AdapterResult,
  type HealthCheckResult,
  type IntegrationEnvironment,
  type LenderApiRefusal,
} from '@dsa/contracts';
import type { AdapterCallContext, BaseAdapter } from '../adapter';
import type { ResolvedCredentials } from '../vault-port';
import {
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  endpointProblem,
  failure,
  httpFailure,
  networkFailure,
  type Failure,
} from './vendor-http';

export const LENDER_REST_PROVIDER_ID = 'LENDER_REST';
/** The largest package pushed inline, as base64 text. A larger one is refused here, before any call. */
export const MAX_PACKAGE_BASE64_CHARS = 20_000_000;

/** The part of fetch this adapter uses; a test passes its own. */
export type LenderFetch = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
    redirect: 'error';
  },
) => Promise<{ status: number; text(): Promise<string> }>;

export interface LenderRestConfig {
  apiEndpoint?: string;
  timeoutMs?: number;
  pollIntervalMinutes?: number;
}

export interface LenderPushInput {
  kind: 'PUSH_CASE';
  caseReference: string;
  attemptNo: number;
  productCategory: string;
  packageSha256: string;
  packageFileName: string;
  packageBase64: string;
  correlationId: string;
}
export interface LenderStatusInput {
  kind: 'FETCH_STATUS';
  lenderReference: string;
  correlationId: string;
}
export interface LenderPushData {
  reference: string;
  lenderStatus: string | null;
}
export interface LenderStatusData {
  lenderStatus: string;
  reasonText: string | null;
  query: { text: string; dueDate: string | null } | null;
}
export interface LenderFailureData {
  outcome: 'REFUSED' | 'NOT_FOUND' | 'UNKNOWN';
  reason: LenderApiRefusal | null;
}

const REFERENCE = /^[A-Za-z0-9._:/-]{1,100}$/;
const STATUS_WORD = /^[A-Za-z0-9 _.-]{1,60}$/;
const CASE_REF = /^[A-Za-z0-9_-]{1,100}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const asObject = (text: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(text) as unknown;
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const word = (v: unknown): string | null =>
  typeof v === 'string' && STATUS_WORD.test(v.trim()) ? v.trim() : null;
const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null;

/** The body of a status read or a webhook, as far as it can be trusted; null when it does not name a status. */
export function readLenderStatus(body: Record<string, unknown>): LenderStatusData | null {
  const lenderStatus = word(body.status);
  if (!lenderStatus) return null;
  const q = body.query;
  const query =
    q !== null && typeof q === 'object' && !Array.isArray(q) && text((q as { text?: unknown }).text, 1000)
      ? {
          text: text((q as { text?: unknown }).text, 1000)!,
          dueDate:
            typeof (q as { dueDate?: unknown }).dueDate === 'string' &&
            DAY.test((q as { dueDate: string }).dueDate)
              ? (q as { dueDate: string }).dueDate
              : null,
        }
      : null;
  return { lenderStatus, reasonText: text(body.reason, 1000), query };
}

export class LenderRestAdapter implements BaseAdapter<LenderRestConfig> {
  readonly providerId = LENDER_REST_PROVIDER_ID;
  readonly supportedCapabilities = [LENDER_API_CAPABILITY] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];

  private readonly fetchImpl: LenderFetch;

  constructor(options: { fetchImpl?: LenderFetch } = {}) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
    if (!config || typeof config !== 'object')
      return { valid: false, errors: ['Configuration must be an object'] };
    const c = config as Record<string, unknown>;
    const errors: string[] = [];
    const problem = endpointProblem(c.apiEndpoint);
    if (problem !== null) errors.push(problem);
    if (
      c.timeoutMs !== undefined &&
      (typeof c.timeoutMs !== 'number' ||
        !Number.isInteger(c.timeoutMs) ||
        c.timeoutMs < 100 ||
        c.timeoutMs > MAX_TIMEOUT_MS)
    ) {
      errors.push(`timeoutMs must be a whole number of milliseconds between 100 and ${MAX_TIMEOUT_MS}`);
    }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined };
  }

  /** GET {apiEndpoint}/v1/health with the connection's key. */
  async checkHealth(config: LenderRestConfig, credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const started = Date.now();
    const result = (healthy: boolean, message: string, statusCode: number): HealthCheckResult => ({
      healthy,
      latencyMs: Math.max(1, Date.now() - started),
      message,
      checkedAt: new Date().toISOString(),
      statusCode,
    });
    if (endpointProblem(config?.apiEndpoint) !== null)
      return result(false, 'The banking partner API endpoint is not configured.', 422);
    if (!credentials.apiKey)
      return result(false, 'The banking partner API key could not be read from the vault.', 401);
    try {
      const res = await this.fetchImpl(`${String(config.apiEndpoint).replace(/\/+$/, '')}/v1/health`, {
        method: 'GET',
        headers: { authorization: `Bearer ${credentials.apiKey}`, accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeout(config)),
        redirect: 'error',
      });
      return res.status >= 200 && res.status < 300
        ? result(true, 'The banking partner API answers.', res.status)
        : result(false, `The banking partner API answered HTTP ${res.status}.`, res.status);
    } catch (err) {
      return result(false, networkFailure(err).message, 504);
    }
  }

  private timeout(config: LenderRestConfig | undefined): number {
    return typeof config?.timeoutMs === 'number' &&
      config.timeoutMs >= 100 &&
      config.timeoutMs <= MAX_TIMEOUT_MS
      ? config.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: LenderRestConfig,
    credentials: ResolvedCredentials,
    context: AdapterCallContext,
  ): Promise<AdapterResult<TOutput>> {
    const start = Date.now();
    const metadata = (extra: Partial<AdapterExecutionMetadata> = {}): AdapterExecutionMetadata => ({
      provider: this.providerId,
      capability,
      environment: context.environment ?? 'SANDBOX',
      durationMs: Math.max(1, Date.now() - start),
      ...extra,
    });
    const fail = (f: Failure, data: LenderFailureData): AdapterResult<TOutput> => ({
      success: false,
      data: data as TOutput,
      error: { code: f.code, message: f.message, retryable: f.retryable },
      metadata: metadata(f.httpStatus !== undefined ? { httpStatus: f.httpStatus } : {}),
    });
    const refuse = (reason: LenderApiRefusal, message: string) =>
      fail(failure('VALIDATION_ERROR', message, 422), { outcome: 'REFUSED', reason });
    const ok = (data: LenderPushData | LenderStatusData, httpStatus: number): AdapterResult<TOutput> => ({
      success: true,
      data: data as TOutput,
      metadata: metadata({ httpStatus }),
    });

    if (capability !== LENDER_API_CAPABILITY) {
      return refuse('CONNECTION_UNUSABLE', `Capability ${capability} is not supported by LenderRestAdapter.`);
    }
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (endpointProblem(config?.apiEndpoint) !== null) {
      return refuse(
        'CONNECTION_UNUSABLE',
        'The lender connection is not usable: its API endpoint is not configured.',
      );
    }
    if (!credentials.apiKey) {
      return refuse(
        'CONNECTION_UNUSABLE',
        'The lender connection is not usable: its credentials could not be read.',
      );
    }
    const base = String(config.apiEndpoint).replace(/\/+$/, '');
    const headers: Record<string, string> = {
      authorization: `Bearer ${credentials.apiKey}`,
      accept: 'application/json',
    };

    if (raw.kind === 'PUSH_CASE') {
      const p = raw as unknown as LenderPushInput;
      if (
        typeof p.caseReference !== 'string' ||
        !CASE_REF.test(p.caseReference) ||
        !Number.isInteger(p.attemptNo) ||
        typeof p.packageBase64 !== 'string' ||
        p.packageBase64 === '' ||
        typeof p.packageFileName !== 'string' ||
        !/^[A-Za-z0-9._-]{1,120}$/.test(p.packageFileName) ||
        !/^[0-9a-f]{64}$/.test(String(p.packageSha256)) ||
        typeof p.productCategory !== 'string'
      ) {
        return refuse('REJECTED_BY_LENDER', 'The case to push is not well formed.');
      }
      if (p.packageBase64.length > MAX_PACKAGE_BASE64_CHARS) {
        return fail(failure('VALIDATION_ERROR', 'The submission package is too large to push.', 413), {
          outcome: 'REFUSED',
          reason: 'TOO_LARGE',
        });
      }
      let res: Awaited<ReturnType<LenderFetch>>;
      let bodyText: string;
      try {
        res = await this.fetchImpl(`${base}/v1/cases`, {
          method: 'POST',
          headers: {
            ...headers,
            'content-type': 'application/json',
            'idempotency-key': `push-${p.caseReference}-${p.attemptNo}`,
          },
          body: JSON.stringify({
            caseReference: p.caseReference,
            attemptNo: p.attemptNo,
            productCategory: p.productCategory,
            package: { fileName: p.packageFileName, sha256: p.packageSha256, contentBase64: p.packageBase64 },
          }),
          signal: AbortSignal.timeout(this.timeout(config)),
          // The key must never follow a redirect to another host.
          redirect: 'error',
        });
        bodyText = await res.text();
      } catch (err) {
        return fail(networkFailure(err), { outcome: 'UNKNOWN', reason: null });
      }
      if ((res.status >= 200 && res.status < 300) || res.status === 409) {
        const body = asObject(bodyText);
        const reference =
          typeof body?.reference === 'string' && REFERENCE.test(body.reference) ? body.reference : null;
        if (reference) return ok({ reference, lenderStatus: word(body?.status) }, res.status);
        // Accepted without a usable reference: the case cannot be followed, and a retry is safe because the push is idempotent.
        if (res.status !== 409) {
          return fail(
            failure(
              'DEPENDENCY_UNAVAILABLE',
              'The lender accepted the case but gave no usable reference.',
              res.status,
            ),
            {
              outcome: 'UNKNOWN',
              reason: null,
            },
          );
        }
        return refuse('REJECTED_BY_LENDER', 'The lender says the case already exists but gave no reference.');
      }
      return this.classify(res.status, 'push', fail);
    }

    if (raw.kind === 'FETCH_STATUS') {
      const s = raw as unknown as LenderStatusInput;
      if (
        typeof s.lenderReference !== 'string' ||
        !REFERENCE.test(s.lenderReference) ||
        s.lenderReference.includes('..')
      ) {
        return refuse('REJECTED_BY_LENDER', 'The lender reference is not well formed.');
      }
      let res: Awaited<ReturnType<LenderFetch>>;
      let bodyText: string;
      try {
        res = await this.fetchImpl(`${base}/v1/cases/${encodeURIComponent(s.lenderReference)}`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(this.timeout(config)),
          redirect: 'error',
        });
        bodyText = await res.text();
      } catch (err) {
        return fail(networkFailure(err), { outcome: 'UNKNOWN', reason: null });
      }
      if (res.status >= 200 && res.status < 300) {
        const status = readLenderStatus(asObject(bodyText) ?? {});
        if (status) return ok(status, res.status);
        return fail(
          failure('DEPENDENCY_UNAVAILABLE', 'The lender answered without a readable status.', res.status),
          {
            outcome: 'UNKNOWN',
            reason: null,
          },
        );
      }
      return this.classify(res.status, 'status', fail);
    }

    return refuse('REJECTED_BY_LENDER', 'The request is not a push or a status read.');
  }

  /** Every non-success HTTP answer, as one fixed outcome. Nothing the lender sent is repeated. */
  private classify<TOutput>(
    status: number,
    call: 'push' | 'status',
    fail: (f: Failure, data: LenderFailureData) => AdapterResult<TOutput>,
  ): AdapterResult<TOutput> {
    if (status === 401 || status === 403) {
      return fail(httpFailure(status, 'The banking partner API'), {
        outcome: 'REFUSED',
        reason: 'AUTHORISATION_REJECTED',
      });
    }
    if (status === 429)
      return fail(httpFailure(status, 'The banking partner API'), { outcome: 'REFUSED', reason: 'RATE_LIMITED' });
    if (status === 413) {
      return fail(failure('VALIDATION_ERROR', 'The banking partner API says the package is too large.', status), {
        outcome: 'REFUSED',
        reason: 'TOO_LARGE',
      });
    }
    if (status === 404) {
      return call === 'status'
        ? fail(httpFailure(status, 'The banking partner API'), { outcome: 'NOT_FOUND', reason: null })
        : fail(httpFailure(status, 'The banking partner API'), { outcome: 'REFUSED', reason: 'CONNECTION_UNUSABLE' });
    }
    if (status === 408 || status >= 500) {
      return fail(httpFailure(status, 'The banking partner API'), { outcome: 'UNKNOWN', reason: null });
    }
    return fail(httpFailure(status, 'The banking partner API'), { outcome: 'REFUSED', reason: 'REJECTED_BY_LENDER' });
  }
}
