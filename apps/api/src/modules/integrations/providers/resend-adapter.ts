// apps/api/src/modules/integrations/providers/resend-adapter.ts
// Module 28: Integration Management (MOD-INT) — the email adapter (P4-08): MESSAGING.EMAIL through Resend. The request and answer formats are in
// resend-email.ts. A send is real (one HTTPS call, the key from the vault), is attempted once, and a failure is a result, never a thrown error
// and never a made-up message id.
import type {
  AdapterExecutionMetadata,
  AdapterResult,
  HealthCheckResult,
  IntegrationEnvironment,
} from '@dsa/contracts';
import type { AdapterCallContext, BaseAdapter } from '../adapter';
import type { ResolvedCredentials } from '../vault-port';
import {
  sendResendEmail,
  validateEmailConfig,
  type EmailAdapterInput,
  type ResendConfig,
} from './resend-email';
import type { WhatsAppFailureData, WhatsAppSendOutput } from './twilio-whatsapp';
import { MAX_TIMEOUT_MS, type FetchLike } from './vendor-http';

export const EMAIL_PROVIDER_ID = 'RESEND';
export const EMAIL_CAPABILITY = 'MESSAGING.EMAIL';

export interface ResendAdapterOptions {
  fetchImpl?: FetchLike;
}

export class ResendAdapter implements BaseAdapter<ResendConfig> {
  readonly providerId = EMAIL_PROVIDER_ID;
  readonly supportedCapabilities = [EMAIL_CAPABILITY] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];

  private readonly fetchImpl: FetchLike;

  constructor(options: ResendAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
    if (!config || typeof config !== 'object') {
      return { valid: false, errors: ['Configuration must be an object'] };
    }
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
    errors.push(...validateEmailConfig(c));
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined };
  }

  /** Reports whether a key was resolved from the vault. It does not call the provider. */
  async checkHealth(_config: ResendConfig, credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const hasKey = Boolean(credentials.apiKey || credentials.authToken);
    return {
      healthy: hasKey,
      latencyMs: 1,
      message: hasKey
        ? 'Email provider key resolved from the vault (reachability is not probed)'
        : 'Missing email provider key in vault',
      checkedAt: new Date().toISOString(),
      statusCode: hasKey ? 200 : 401,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: ResendConfig,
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
      error: { code: 'VALIDATION_ERROR', message, retryable: false },
      metadata: metadata({ httpStatus: 422 }),
    });

    if (capability !== EMAIL_CAPABILITY)
      return refuse(`Capability ${capability} is not supported by ResendAdapter.`);
    // What the caller sent is checked here, field by field: this adapter trusts no shape it did not read itself.
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (
      raw.kind !== 'SEND_EMAIL' ||
      typeof raw.to !== 'string' ||
      typeof raw.subject !== 'string' ||
      typeof raw.body !== 'string'
    ) {
      return refuse('The email request needs an address, a subject and a text.');
    }
    const request: EmailAdapterInput = {
      kind: 'SEND_EMAIL',
      to: raw.to,
      subject: raw.subject,
      body: raw.body,
      correlationId: typeof raw.correlationId === 'string' ? raw.correlationId : '',
    };
    // P4-05: attachments, read field by field like the rest; a malformed one refuses the email rather than sending it without the file.
    if (raw.attachments !== undefined) {
      const list = Array.isArray(raw.attachments) ? (raw.attachments as unknown[]) : null;
      const parsed = list?.map((a) => {
        const o = (a !== null && typeof a === 'object' ? a : {}) as Record<string, unknown>;
        return typeof o.filename === 'string' &&
          typeof o.contentType === 'string' &&
          typeof o.content === 'string'
          ? { filename: o.filename, contentType: o.contentType, content: o.content }
          : null;
      });
      if (!parsed || parsed.some((a) => a === null))
        return refuse('An email attachment needs a file name, a type and its content.');
      request.attachments = parsed as NonNullable<EmailAdapterInput['attachments']>;
    }

    const outcome = await sendResendEmail(
      { fetchImpl: this.fetchImpl, config, apiKey: credentials.apiKey ?? credentials.authToken },
      request,
    );
    if (outcome.ok) {
      const output: WhatsAppSendOutput = outcome.value;
      return {
        success: true,
        data: output as TOutput,
        metadata: metadata({ httpStatus: 200, externalTransactionId: output.providerMessageId }),
      };
    }
    const data: WhatsAppFailureData = { delivery: outcome.delivery, called: outcome.called };
    return {
      success: false,
      data: data as TOutput,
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
