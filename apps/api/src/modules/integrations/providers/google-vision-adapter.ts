// apps/api/src/modules/integrations/providers/google-vision-adapter.ts
// Module 28: Integration Management (MOD-INT) — the document text adapter (P4-07): STORAGE.DOC_OCR through Google Cloud Vision. The request and
// answer formats are in google-vision-ocr.ts. A read is one HTTPS call with the key from the vault; a failure is a result, never a thrown error and
// never made-up text. Nothing here logs, and nothing built here carries the file or the text except the successful result's `text`.
import type {
  AdapterExecutionMetadata,
  AdapterResult,
  HealthCheckResult,
  IntegrationEnvironment,
} from '@dsa/contracts';
import type { AdapterCallContext, BaseAdapter } from '../adapter';
import type { ResolvedCredentials } from '../vault-port';
import {
  readTextWithVision,
  validateVisionConfig,
  type OcrAdapterInput,
  type VisionConfig,
} from './google-vision-ocr';
import { MAX_TIMEOUT_MS, type FetchLike } from './vendor-http';

export const OCR_PROVIDER_ID = 'GOOGLE_VISION';
export const OCR_CAPABILITY = 'STORAGE.DOC_OCR';

export interface OcrSuccessData {
  text: string;
}
/** What a failed read says about the read: surely not read (the vendor refused the file or the key), or unknown (it may be tried again). */
export interface OcrFailureData {
  outcome: 'NOT_READ' | 'UNKNOWN';
  called: boolean;
}

export class GoogleVisionAdapter implements BaseAdapter<VisionConfig> {
  readonly providerId = OCR_PROVIDER_ID;
  readonly supportedCapabilities = [OCR_CAPABILITY] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];

  private readonly fetchImpl: FetchLike;

  constructor(options: { fetchImpl?: FetchLike } = {}) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
    if (!config || typeof config !== 'object')
      return { valid: false, errors: ['Configuration must be an object'] };
    const c = config as Record<string, unknown>;
    const errors: string[] = [];
    if (
      c.timeoutMs !== undefined &&
      (typeof c.timeoutMs !== 'number' ||
        !Number.isInteger(c.timeoutMs) ||
        c.timeoutMs < 100 ||
        c.timeoutMs > MAX_TIMEOUT_MS)
    ) {
      errors.push(`timeoutMs must be a whole number of milliseconds between 100 and ${MAX_TIMEOUT_MS}`);
    }
    errors.push(...validateVisionConfig(c));
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined };
  }

  /** Reports whether a key was resolved from the vault. It does not call the provider. */
  async checkHealth(_config: VisionConfig, credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const hasKey = Boolean(credentials.apiKey);
    return {
      healthy: hasKey,
      latencyMs: 1,
      message: hasKey
        ? 'Text-reading provider key resolved from the vault (reachability is not probed)'
        : 'Missing text-reading provider key in vault',
      checkedAt: new Date().toISOString(),
      statusCode: hasKey ? 200 : 401,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: VisionConfig,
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
    const refuse = (message: string): AdapterResult<TOutput> => ({
      success: false,
      data: { outcome: 'NOT_READ', called: false } satisfies OcrFailureData as TOutput,
      error: { code: 'VALIDATION_ERROR', message, retryable: false },
      metadata: metadata({ httpStatus: 422 }),
    });
    if (capability !== OCR_CAPABILITY)
      return refuse(`Capability ${capability} is not supported by GoogleVisionAdapter.`);
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const mime = raw.mimeType;
    if (
      raw.kind !== 'READ_TEXT' ||
      typeof raw.contentBase64 !== 'string' ||
      (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'application/pdf')
    ) {
      return refuse('The read request needs a file as a JPEG, a PNG or a PDF.');
    }
    const request: OcrAdapterInput = {
      kind: 'READ_TEXT',
      mimeType: mime,
      contentBase64: raw.contentBase64,
      correlationId: typeof raw.correlationId === 'string' ? raw.correlationId : '',
    };
    const outcome = await readTextWithVision(
      { fetchImpl: this.fetchImpl, config, apiKey: credentials.apiKey },
      request,
    );
    if (outcome.ok) {
      return {
        success: true,
        data: { text: outcome.text } satisfies OcrSuccessData as TOutput,
        metadata: metadata({ httpStatus: 200 }),
      };
    }
    return {
      success: false,
      data: { outcome: outcome.outcome, called: outcome.called } satisfies OcrFailureData as TOutput,
      error: {
        code: outcome.failure.code,
        message: outcome.failure.message,
        retryable: outcome.failure.retryable,
      },
      metadata: metadata(
        outcome.failure.httpStatus !== undefined ? { httpStatus: outcome.failure.httpStatus } : {},
      ),
    };
  }
}
