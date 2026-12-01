// apps/api/src/modules/integrations/providers/fraud-rest-adapter.ts
// Module 28: Integration Management (MOD-INT) — the fraud REST adapter (P4-16): FRAUD.CHECK asks a fraud vendor to rate an application LOW, MEDIUM or
// HIGH. One adapter serves every vendor whose API follows the shape below; a vendor whose API differs gets its own file like this one, not a change
// to this one. The format is below; the rest of the code knows none of it.
//
// Data handling. The request carries the applicant's name, mobile number, e-mail address and pincode, the product and the amount, and our reference
// for the application: never a PAN, an Aadhaar number, a date of birth or a document. The credential (`apiKey`) goes in one header, never in a URL, a
// log or an error. The answer is read for a band, a count of signals and a vendor reference only: no text of the vendor's is kept. No message built
// here contains what was sent: a failure carries a fixed word.
//
// ── ASSUMED VENDOR CONTRACT (invented to be reasonable, NOT read from a vendor's API document: none has been chosen yet) ──────────────────────────
//   check    POST {apiEndpoint}/v1/risk-checks     headers: Authorization: Bearer <apiKey>, Idempotency-Key: risk-<applicationRef>-<correlationId>
//            body {"reference","applicant":{"name","mobile","email","pincode"},"loan":{"productCategory","requestedAmount"}}
//            answer 200 or 201: {"riskBand": "LOW" | "MEDIUM" | "HIGH", "signals"?: [ ... ], "checkId"?: "<the vendor's reference>"}
//            400 or 422: the vendor refuses this request. 401 or 403: the credential is not accepted. 429: rate limit. 5xx or a timeout: unavailable.
//   health   GET  {apiEndpoint}/v1/health          200 when it is up.
//   To confirm with the first vendor: every path, header and field name above; what it needs to match a person (a PAN? a date of birth?) and whether
//   it may be sent them; whether a repeated key returns the same answer; the real bands or scores and what a signal is.
// The adapter never repeats a call (a vendor may charge for each). A timeout or a busy vendor is reported as retryable; the check records it and the
// stage job tries again later.
import {
  FRAUD_CAPABILITY,
  FRAUD_BANDS,
  type AdapterExecutionMetadata,
  type AdapterResult,
  type FraudBand,
  type FraudVendorError,
  type HealthCheckResult,
  type IntegrationEnvironment,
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

export const FRAUD_REST_PROVIDER_ID = 'FRAUD_REST';

/** The part of fetch this adapter uses; a test passes its own. */
export type FraudFetch = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
    redirect: 'error';
  },
) => Promise<{ status: number; text(): Promise<string> }>;

export interface FraudRestConfig {
  apiEndpoint?: string;
  timeoutMs?: number;
}

export interface FraudCheckInput {
  applicationRef: string;
  customerName: string;
  mobile: string | null;
  email: string | null;
  pincode: string | null;
  productCategory: string;
  requestedAmount: string;
  correlationId: string;
}
export interface FraudCheckData {
  band: FraudBand;
  signalCount: number;
  reference: string | null;
}
export interface FraudFailureData {
  outcome: 'ERROR';
  reason: FraudVendorError;
  retryable: boolean;
}

const REFERENCE = /^[A-Za-z0-9._:/-]{1,100}$/;
const APPLICATION_REF = /^[A-Za-z0-9_-]{1,100}$/;

const asObject = (text: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(text) as unknown;
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** The band a vendor named, or null when it named none we know. Case does not matter. */
export function readBand(value: unknown): FraudBand | null {
  if (typeof value !== 'string') return null;
  const band = value.trim().toUpperCase();
  return (FRAUD_BANDS as readonly string[]).includes(band) ? (band as FraudBand) : null;
}

/** The body of a risk check answer, as far as it can be trusted; null when it names no band. Nothing else of it is kept. */
export function readFraudAnswer(body: Record<string, unknown>): FraudCheckData | null {
  const band = readBand(body.riskBand);
  if (!band) return null;
  const signals = Array.isArray(body.signals) ? Math.min(body.signals.length, 99) : 0;
  const reference = typeof body.checkId === 'string' && REFERENCE.test(body.checkId) ? body.checkId : null;
  return { band, signalCount: signals, reference };
}

export class FraudRestAdapter implements BaseAdapter<FraudRestConfig> {
  readonly providerId = FRAUD_REST_PROVIDER_ID;
  readonly supportedCapabilities = [FRAUD_CAPABILITY] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];

  private readonly fetchImpl: FraudFetch;

  constructor(options: { fetchImpl?: FraudFetch } = {}) {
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

  private timeout(config: FraudRestConfig | undefined): number {
    return typeof config?.timeoutMs === 'number' &&
      config.timeoutMs >= 100 &&
      config.timeoutMs <= MAX_TIMEOUT_MS
      ? config.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  }

  /** GET {apiEndpoint}/v1/health with the connection's key. */
  async checkHealth(config: FraudRestConfig, credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const started = Date.now();
    const result = (healthy: boolean, message: string, statusCode: number): HealthCheckResult => ({
      healthy,
      latencyMs: Math.max(1, Date.now() - started),
      message,
      checkedAt: new Date().toISOString(),
      statusCode,
    });
    if (endpointProblem(config?.apiEndpoint) !== null)
      return result(false, 'The fraud vendor endpoint is not configured.', 422);
    if (!credentials.apiKey)
      return result(false, 'The fraud vendor API key could not be read from the vault.', 401);
    try {
      const res = await this.fetchImpl(`${String(config.apiEndpoint).replace(/\/+$/, '')}/v1/health`, {
        method: 'GET',
        headers: { authorization: `Bearer ${credentials.apiKey}`, accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeout(config)),
        redirect: 'error',
      });
      return res.status >= 200 && res.status < 300
        ? result(true, 'The fraud vendor answers.', res.status)
        : result(false, `The fraud vendor answered HTTP ${res.status}.`, res.status);
    } catch (err) {
      return result(false, networkFailure(err).message, 504);
    }
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: FraudRestConfig,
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
    const fail = (f: Failure, data: FraudFailureData): AdapterResult<TOutput> => ({
      success: false,
      data: data as TOutput,
      error: { code: f.code, message: f.message, retryable: f.retryable },
      metadata: metadata(f.httpStatus !== undefined ? { httpStatus: f.httpStatus } : {}),
    });
    const refuse = (reason: FraudVendorError, message: string) =>
      fail(failure('VALIDATION_ERROR', message, 422), { outcome: 'ERROR', reason, retryable: false });

    if (capability !== FRAUD_CAPABILITY) {
      return refuse('CONNECTION_UNUSABLE', `Capability ${capability} is not supported by FraudRestAdapter.`);
    }
    if (endpointProblem(config?.apiEndpoint) !== null) {
      return refuse(
        'CONNECTION_UNUSABLE',
        'The fraud vendor connection is not usable: its API endpoint is not configured.',
      );
    }
    if (!credentials.apiKey) {
      return refuse(
        'CONNECTION_UNUSABLE',
        'The fraud vendor connection is not usable: its credentials could not be read.',
      );
    }
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Partial<FraudCheckInput>;
    if (
      typeof raw.applicationRef !== 'string' ||
      !APPLICATION_REF.test(raw.applicationRef) ||
      typeof raw.customerName !== 'string' ||
      raw.customerName.trim() === '' ||
      typeof raw.productCategory !== 'string' ||
      typeof raw.requestedAmount !== 'string'
    ) {
      return refuse('REJECTED_BY_VENDOR', 'The application to check is not well formed.');
    }
    const key = `risk-${raw.applicationRef}-${String(raw.correlationId ?? '')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 60)}`;

    let res: Awaited<ReturnType<FraudFetch>>;
    let bodyText: string;
    try {
      res = await this.fetchImpl(`${String(config.apiEndpoint).replace(/\/+$/, '')}/v1/risk-checks`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${credentials.apiKey}`,
          accept: 'application/json',
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify({
          reference: raw.applicationRef,
          applicant: {
            name: raw.customerName,
            mobile: raw.mobile ?? null,
            email: raw.email ?? null,
            pincode: raw.pincode ?? null,
          },
          loan: { productCategory: raw.productCategory, requestedAmount: raw.requestedAmount },
        }),
        signal: AbortSignal.timeout(this.timeout(config)),
        // The key must never follow a redirect to another host.
        redirect: 'error',
      });
      bodyText = await res.text();
    } catch (err) {
      return fail(networkFailure(err), { outcome: 'ERROR', reason: 'UNAVAILABLE', retryable: true });
    }

    if (res.status >= 200 && res.status < 300) {
      const answer = readFraudAnswer(asObject(bodyText) ?? {});
      if (answer) {
        return { success: true, data: answer as TOutput, metadata: metadata({ httpStatus: res.status }) };
      }
      // A 2xx that names no band is not a pass and not a refusal: the vendor did not give an answer we can read.
      return fail(
        failure(
          'DEPENDENCY_UNAVAILABLE',
          'The fraud vendor answered without a readable risk band.',
          res.status,
        ),
        { outcome: 'ERROR', reason: 'UNAVAILABLE', retryable: true },
      );
    }
    return this.classify(res.status, fail);
  }

  /** Every non-success HTTP answer, as one fixed outcome. Nothing the vendor sent is repeated. */
  private classify<TOutput>(
    status: number,
    fail: (f: Failure, data: FraudFailureData) => AdapterResult<TOutput>,
  ): AdapterResult<TOutput> {
    const f = httpFailure(status, 'The fraud vendor');
    if (status === 401 || status === 403) {
      return fail(f, { outcome: 'ERROR', reason: 'AUTHORISATION_REJECTED', retryable: false });
    }
    if (status === 429) return fail(f, { outcome: 'ERROR', reason: 'RATE_LIMITED', retryable: true });
    if (status === 408 || status >= 500) {
      return fail(f, { outcome: 'ERROR', reason: 'UNAVAILABLE', retryable: true });
    }
    return fail(f, { outcome: 'ERROR', reason: 'REJECTED_BY_VENDOR', retryable: false });
  }
}
