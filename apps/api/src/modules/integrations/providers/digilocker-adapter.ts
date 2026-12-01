// apps/api/src/modules/integrations/providers/digilocker-adapter.ts
// Module 28: Integration Management (MOD-INT) — the DigiLocker adapter (P4-07): VERIFICATION.DIGILOCKER fetches one document a customer issued to
// DigiLocker, with the customer's own authorisation. The format is below; the rest of the code knows none of it.
//
// Data handling. The customer's authorisation (`accessToken`) goes to DigiLocker in one header and nowhere else: it is not stored, not logged,
// not in an error, and the registry's call log redacts any key containing "token". The file that comes back is returned as base64 to the caller,
// which scans it and stores it like an upload; it is NOT trusted here. Only a file up to 10 MB is taken.
//
// ── ASSUMED VENDOR CONTRACT (read from the DigiLocker requester API description, NOT run against a DigiLocker partner account) ───────────────
//   fetch    GET {apiEndpoint}/public/oauth2/1/file/{uri}   with header  Authorization: Bearer <the customer's access token>
//            answer 200: the file itself, with its Content-Type (application/pdf, image/jpeg, image/png; DigiLocker also issues XML, which is
//            refused here). 401 or 403: the authorisation is not valid or has expired. 404: no such document. 429: rate limit. 5xx: unavailable.
//   NOT part of this adapter: the customer's redirect to DigiLocker to authorise, and the callback that yields the access token. They need partner
//   registration and a redirect address, and are not built; this adapter is given a token that was obtained some other way.
// A read changes nothing at DigiLocker, so a gateway error or a timeout may be tried again.
import type {
  AdapterExecutionMetadata,
  AdapterResult,
  HealthCheckResult,
  IntegrationEnvironment,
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

export const DIGILOCKER_PROVIDER_ID = 'DIGILOCKER';
export const DIGILOCKER_CAPABILITY = 'VERIFICATION.DIGILOCKER';
export const MAX_DIGILOCKER_FILE_BYTES = 10 * 1024 * 1024;

/** The part of fetch this adapter uses; a test passes its own. */
export type GetFetch = (
  url: string,
  init: { method: 'GET'; headers: Record<string, string>; signal: AbortSignal; redirect: 'error' },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface DigiLockerConfig {
  apiEndpoint?: string;
  timeoutMs?: number;
}
export interface DigiLockerAdapterInput {
  kind: 'FETCH_DOCUMENT';
  documentUri: string;
  /** The customer's access token. The registry's call log redacts it because of the word "token". */
  accessToken: string;
  correlationId: string;
}
export interface DigiLockerSuccessData {
  contentBase64: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
}
export interface DigiLockerFailureData {
  outcome: 'NOT_FETCHED' | 'UNKNOWN';
  reason:
    | 'AUTHORISATION_REJECTED'
    | 'DOCUMENT_NOT_FOUND'
    | 'PROVIDER_REFUSED'
    | 'RATE_LIMITED'
    | 'CONNECTION_UNUSABLE'
    | null;
}

const URI = /^[A-Za-z0-9:/._-]{1,300}$/;
const ACCEPTED = new Set(['application/pdf', 'image/jpeg', 'image/png']);

export class DigiLockerAdapter implements BaseAdapter<DigiLockerConfig> {
  readonly providerId = DIGILOCKER_PROVIDER_ID;
  readonly supportedCapabilities = [DIGILOCKER_CAPABILITY] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];

  private readonly fetchImpl: GetFetch;

  constructor(options: { fetchImpl?: GetFetch } = {}) {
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

  /** DigiLocker has no key of ours to check: the customer's token is what authorises. Health is "the endpoint is configured". */
  async checkHealth(config: DigiLockerConfig, _credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const ok = endpointProblem(config?.apiEndpoint) === null;
    return {
      healthy: ok,
      latencyMs: 1,
      message: ok
        ? 'DigiLocker endpoint configured (reachability is not probed)'
        : 'DigiLocker endpoint is not configured',
      checkedAt: new Date().toISOString(),
      statusCode: ok ? 200 : 422,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: DigiLockerConfig,
    _credentials: ResolvedCredentials,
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
    const fail = (f: Failure, data: DigiLockerFailureData): AdapterResult<TOutput> => ({
      success: false,
      data: data as TOutput,
      error: { code: f.code, message: f.message, retryable: f.retryable },
      metadata: metadata(f.httpStatus !== undefined ? { httpStatus: f.httpStatus } : {}),
    });
    const refuse = (message: string, reason: DigiLockerFailureData['reason'] = 'PROVIDER_REFUSED') =>
      fail(failure('VALIDATION_ERROR', message, 422), { outcome: 'NOT_FETCHED', reason });

    if (capability !== DIGILOCKER_CAPABILITY)
      return refuse(`Capability ${capability} is not supported by DigiLockerAdapter.`);
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (
      raw.kind !== 'FETCH_DOCUMENT' ||
      typeof raw.documentUri !== 'string' ||
      !URI.test(raw.documentUri) ||
      raw.documentUri.includes('..')
    ) {
      return refuse('The DigiLocker request needs the uri DigiLocker issued for the document.');
    }
    if (typeof raw.accessToken !== 'string' || raw.accessToken.length < 8)
      return refuse('The DigiLocker request needs the customer authorisation.', 'AUTHORISATION_REJECTED');
    const base = endpointProblem(config.apiEndpoint);
    if (base !== null)
      return refuse(
        `The DigiLocker connection is not usable: ${base.replace('apiEndpoint', 'the API endpoint')}.`,
        'CONNECTION_UNUSABLE',
      );
    const timeoutMs =
      typeof config.timeoutMs === 'number' && config.timeoutMs >= 100 && config.timeoutMs <= MAX_TIMEOUT_MS
        ? config.timeoutMs
        : DEFAULT_TIMEOUT_MS;
    const url = `${String(config.apiEndpoint).replace(/\/+$/, '')}/public/oauth2/1/file/${raw.documentUri}`;

    let res: Awaited<ReturnType<GetFetch>>;
    try {
      res = await this.fetchImpl(url, {
        method: 'GET',
        headers: { authorization: `Bearer ${raw.accessToken}`, accept: '*/*' },
        signal: AbortSignal.timeout(timeoutMs),
        // The customer's token must never follow a redirect to another host.
        redirect: 'error',
      });
    } catch (err) {
      return fail(networkFailure(err), { outcome: 'UNKNOWN', reason: null });
    }
    if (res.status === 401 || res.status === 403)
      return fail(failure('FORBIDDEN', 'DigiLocker did not accept the customer authorisation.', res.status), {
        outcome: 'NOT_FETCHED',
        reason: 'AUTHORISATION_REJECTED',
      });
    if (res.status === 404)
      return fail(failure('NOT_FOUND', 'DigiLocker has no such document.', 404), {
        outcome: 'NOT_FETCHED',
        reason: 'DOCUMENT_NOT_FOUND',
      });
    if (res.status === 429)
      return fail(httpFailure(429, 'DigiLocker'), { outcome: 'NOT_FETCHED', reason: 'RATE_LIMITED' });
    if (res.status === 408 || res.status >= 500)
      return fail(httpFailure(res.status, 'DigiLocker'), { outcome: 'UNKNOWN', reason: null });
    if (res.status < 200 || res.status >= 300)
      return fail(httpFailure(res.status, 'DigiLocker'), {
        outcome: 'NOT_FETCHED',
        reason: 'PROVIDER_REFUSED',
      });
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!ACCEPTED.has(type))
      return fail(
        failure(
          'VALIDATION_ERROR',
          'DigiLocker returned a kind of file that is not accepted (only PDF, JPEG and PNG).',
          422,
        ),
        { outcome: 'NOT_FETCHED', reason: 'PROVIDER_REFUSED' },
      );
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await res.arrayBuffer());
    } catch (err) {
      return fail(networkFailure(err), { outcome: 'UNKNOWN', reason: null });
    }
    if (bytes.length === 0 || bytes.length > MAX_DIGILOCKER_FILE_BYTES) {
      return fail(
        failure('VALIDATION_ERROR', 'DigiLocker returned an empty file or one that is too large.', 422),
        { outcome: 'NOT_FETCHED', reason: 'PROVIDER_REFUSED' },
      );
    }
    return {
      success: true,
      data: {
        contentBase64: bytes.toString('base64'),
        mimeType: type as DigiLockerSuccessData['mimeType'],
      } satisfies DigiLockerSuccessData as TOutput,
      metadata: metadata({ httpStatus: res.status }),
    };
  }
}
