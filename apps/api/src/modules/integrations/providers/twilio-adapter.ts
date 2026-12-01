// apps/api/src/modules/integrations/providers/twilio-adapter.ts
// Module 28: Integration Management (MOD-INT) — Twilio Adapter.
//
// MESSAGING.WHATSAPP is real (P3-03): a template send and a template approval lookup are HTTPS calls to Twilio with the account credentials
// resolved from the vault; every Twilio-specific format lives in twilio-whatsapp.ts. A send is attempted once and a failure is a result,
// never a thrown error and never a made-up message id.
//
// MESSAGING.SMS is real too (P4-08): a SEND_SMS request is one HTTPS call to Twilio (twilio-sms.ts), and in production it needs the DLT entity
// id (connection) and the DLT template id (template). The old simulated answer ({ to, message } with no kind) survives only for tests and a
// local sandbox: it never reports success for a PRODUCTION connection or in a production runtime.

import type {
  AdapterExecutionMetadata,
  AdapterResult,
  HealthCheckResult,
  IntegrationEnvironment,
} from '@dsa/contracts';
import type { AdapterCallContext, BaseAdapter } from '../adapter';
import type { ResolvedCredentials } from '../vault-port';
import { sendTwilioSms, validateSmsConfig, type SmsAdapterInput, type TwilioSmsConfig } from './twilio-sms';
import {
  fetchTemplateApproval,
  sendWhatsAppTemplate,
  validateWhatsAppConfig,
  type TwilioFetch,
  type TwilioWhatsAppConfig,
  type WhatsAppAdapterInput,
  type WhatsAppFailureData,
  type WhatsAppSendOutput,
  type WhatsAppStatusOutput,
} from './twilio-whatsapp';
import { MAX_TIMEOUT_MS } from './vendor-http';

export interface TwilioConfig extends TwilioWhatsAppConfig, TwilioSmsConfig {
  dltTemplateId?: string;
  businessAccountId?: string;
  phoneNumberId?: string;
}

export interface TwilioAdapterOptions {
  fetchImpl?: TwilioFetch;
  /** Where "production" is read from, at call time. Defaults to process.env.NODE_ENV; the registry passes its own. */
  nodeEnv?: () => string | undefined;
}

const WHATSAPP = 'MESSAGING.WHATSAPP';
const SMS = 'MESSAGING.SMS';

export class TwilioAdapter implements BaseAdapter<TwilioConfig> {
  readonly providerId = 'TWILIO';
  readonly supportedCapabilities = [SMS, WHATSAPP] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];

  private readonly fetchImpl: TwilioFetch;
  private readonly nodeEnv: () => string | undefined;

  constructor(options: TwilioAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.nodeEnv = options.nodeEnv ?? (() => process.env.NODE_ENV);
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
    errors.push(...validateWhatsAppConfig(c), ...validateSmsConfig(c));
    const unique = [...new Set(errors)];

    return { valid: unique.length === 0, errors: unique.length > 0 ? unique : undefined };
  }

  /** Reports whether a credential was resolved from the vault. It does not call Twilio. */
  async checkHealth(_config: TwilioConfig, credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const start = Date.now();
    const hasCreds = Boolean(credentials.accountSid || credentials.authToken || credentials.apiKey);
    const latencyMs = Math.max(1, Date.now() - start);

    return {
      healthy: hasCreds,
      latencyMs,
      message: hasCreds
        ? 'Twilio credential resolved from the vault (reachability is not probed)'
        : 'Missing Twilio account credentials in vault',
      checkedAt: new Date().toISOString(),
      statusCode: hasCreds ? 200 : 401,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: TwilioConfig,
    credentials: ResolvedCredentials,
    context: AdapterCallContext,
  ): Promise<AdapterResult<TOutput>> {
    const start = Date.now();
    const environment: IntegrationEnvironment = context.environment ?? 'SANDBOX';
    const metadata = (extra: Partial<AdapterExecutionMetadata> = {}): AdapterExecutionMetadata => ({
      provider: this.providerId,
      capability,
      environment,
      durationMs: Math.max(1, Date.now() - start),
      ...extra,
    });

    if (!(this.supportedCapabilities as readonly string[]).includes(capability)) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Capability ${capability} is not supported by TwilioAdapter.`,
          retryable: false,
        },
        metadata: metadata({ httpStatus: 422 }),
      };
    }

    if (capability === WHATSAPP) {
      return this.executeWhatsApp<TOutput>(input, config, credentials, metadata);
    }

    // MESSAGING.SMS. A SEND_SMS request is real; anything else is the old simulated shape, which is never answered in production.
    const production = environment === 'PRODUCTION' || this.nodeEnv() === 'production';
    if ((input as { kind?: unknown } | null)?.kind === 'SEND_SMS') {
      return this.executeSms<TOutput>(input, config, credentials, metadata, production);
    }
    if (production) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message:
            'An SMS must be sent as a SEND_SMS request in production; the simulated answer is not available there.',
          retryable: false,
        },
        metadata: metadata({ httpStatus: 422 }),
      };
    }
    const payload = input as { to?: string; message?: string };
    const to = payload.to ?? '+919999999999';
    const messageId = `SM_${context.correlationId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}`;
    return {
      success: true,
      data: {
        messageId,
        status: 'queued',
        recipient: to.replace(/(\+\d{2})\d{6}(\d{4})/, '$1XXXXXX$2'),
        channel: 'sms',
      } as TOutput,
      metadata: metadata({ httpStatus: 201, externalTransactionId: messageId }),
    };
  }

  private async executeSms<TOutput>(
    input: unknown,
    config: TwilioConfig,
    credentials: ResolvedCredentials,
    metadata: (extra?: Partial<AdapterExecutionMetadata>) => AdapterExecutionMetadata,
    production: boolean,
  ): Promise<AdapterResult<TOutput>> {
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (typeof raw.mobile !== 'string' || typeof raw.body !== 'string') {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'The SMS request needs a mobile number and a text.',
          retryable: false,
        },
        metadata: metadata({ httpStatus: 422 }),
      };
    }
    const request: SmsAdapterInput = {
      kind: 'SEND_SMS',
      mobile: raw.mobile,
      body: raw.body,
      dltTemplateId: typeof raw.dltTemplateId === 'string' ? raw.dltTemplateId : null,
      correlationId: typeof raw.correlationId === 'string' ? raw.correlationId : '',
    };
    const outcome = await sendTwilioSms(
      {
        fetchImpl: this.fetchImpl,
        config,
        credentials: { accountSid: credentials.accountSid, authToken: credentials.authToken },
      },
      request,
      production,
    );
    if (outcome.ok) {
      const output: WhatsAppSendOutput = outcome.value;
      return {
        success: true,
        data: output as TOutput,
        metadata: metadata({ httpStatus: 201, externalTransactionId: output.providerMessageId }),
      };
    }
    const data: WhatsAppFailureData = {
      delivery: outcome.delivery,
      called: outcome.called,
      ...(outcome.vendorErrorCode ? { vendorErrorCode: outcome.vendorErrorCode } : {}),
    };
    return {
      success: false,
      data: data as TOutput,
      error: {
        code: outcome.failure.code,
        message: outcome.failure.message,
        retryable: outcome.failure.retryable,
        ...(outcome.vendorErrorCode
          ? { details: [{ issue: 'VENDOR_ERROR', meta: { vendorErrorCode: outcome.vendorErrorCode } }] }
          : {}),
      },
      metadata: metadata(
        outcome.failure.httpStatus !== undefined ? { httpStatus: outcome.failure.httpStatus } : {},
      ),
    };
  }

  private async executeWhatsApp<TOutput>(
    input: unknown,
    config: TwilioConfig,
    credentials: ResolvedCredentials,
    metadata: (extra?: Partial<AdapterExecutionMetadata>) => AdapterExecutionMetadata,
  ): Promise<AdapterResult<TOutput>> {
    // What the caller sent is checked here, field by field: this adapter trusts no shape it did not read itself.
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const variables =
      Array.isArray(raw.variables) && raw.variables.every((v) => typeof v === 'string')
        ? (raw.variables as string[])
        : null;
    let request: WhatsAppAdapterInput | null = null;
    if (
      raw.kind === 'SEND_TEMPLATE' &&
      typeof raw.mobile === 'string' &&
      typeof raw.providerTemplateId === 'string' &&
      variables !== null
    ) {
      request = {
        kind: 'SEND_TEMPLATE',
        mobile: raw.mobile,
        providerTemplateId: raw.providerTemplateId,
        language: typeof raw.language === 'string' ? raw.language : 'en',
        variables,
        correlationId: typeof raw.correlationId === 'string' ? raw.correlationId : '',
      };
    } else if (raw.kind === 'TEMPLATE_STATUS' && typeof raw.providerTemplateId === 'string') {
      request = { kind: 'TEMPLATE_STATUS', providerTemplateId: raw.providerTemplateId };
    }
    const options = {
      fetchImpl: this.fetchImpl,
      config,
      credentials: { accountSid: credentials.accountSid, authToken: credentials.authToken },
    };

    if (request?.kind === 'SEND_TEMPLATE') {
      const outcome = await sendWhatsAppTemplate(options, request);
      if (outcome.ok) {
        const output: WhatsAppSendOutput = outcome.value;
        return {
          success: true,
          data: output as TOutput,
          metadata: metadata({ httpStatus: 201, externalTransactionId: output.providerMessageId }),
        };
      }
      const data: WhatsAppFailureData = {
        delivery: outcome.delivery,
        called: outcome.called,
        ...(outcome.vendorErrorCode ? { vendorErrorCode: outcome.vendorErrorCode } : {}),
      };
      return {
        success: false,
        data: data as TOutput,
        error: {
          code: outcome.failure.code,
          message: outcome.failure.message,
          retryable: outcome.failure.retryable,
          ...(outcome.vendorErrorCode
            ? { details: [{ issue: 'VENDOR_ERROR', meta: { vendorErrorCode: outcome.vendorErrorCode } }] }
            : {}),
        },
        metadata: metadata(
          outcome.failure.httpStatus !== undefined ? { httpStatus: outcome.failure.httpStatus } : {},
        ),
      };
    }

    if (request?.kind === 'TEMPLATE_STATUS') {
      const outcome = await fetchTemplateApproval(options, request);
      if (outcome.ok) {
        const output: WhatsAppStatusOutput = outcome.value;
        return { success: true, data: output as TOutput, metadata: metadata({ httpStatus: 200 }) };
      }
      return {
        success: false,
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

    return {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'The WhatsApp request must be a SEND_TEMPLATE or a TEMPLATE_STATUS.',
        retryable: false,
      },
      metadata: metadata({ httpStatus: 422 }),
    };
  }
}
