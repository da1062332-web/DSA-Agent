// apps/api/src/modules/integrations/providers/mock-aa-adapter.ts — owner: Vaibhav (task F-08 Account Aggregator consent; built by Bhushan;
// guest file in the integrations module, Prathamesh's lane, who is told). Simulated Account Aggregator technical provider for capability
// BANKING.AA_CONSENT. The real provider (Setu, Finvu, OneMoney, or an analysis vendor that is also an FIU technical provider) is an open
// decision, so this adapter only fixes the shape every such provider has:
//   CREATE_CONSENT  a one-time consent request for a statement period, sent to the customer's AA by mobile number; returns the handle.
//   FETCH           on an approved consent, fetch the data once and hand it to the provider's analysis; returns the analysis reference.
//   POLL            the analysis result of a reference, mapped by the same toAnalysisOutcome as BANKING.ANALYSE.
// The consent decision arrives as a signed callback through the generic inbound webhook (v1=HMAC(secret, timestamp.raw)); toAaConsentEvent
// maps it. The callback carries only the handle and a status, so it is stored masked like every other provider's.
//
// Data handling. The mobile number goes to the provider only (the AA routes the request by it) and is neither kept nor returned. The fetched
// statements stay with the provider: only the analysis summary comes back, with the last four account digits.
//
// Production. The adapter is `simulated`, so the registry refuses it under NODE_ENV=production and for PRODUCTION connections; it also refuses
// on its own.
import crypto from 'node:crypto';
import type {
  AaConsentStatusEvent,
  AdapterResult,
  HealthCheckResult,
  IntegrationEnvironment,
} from '@dsa/contracts';
import { z } from 'zod';
import { normalizeExternalError, type AdapterCallContext, type BaseAdapter } from '../adapter';
import type { ResolvedCredentials } from '../vault-port';
import { syntheticReport, toAnalysisOutcome, type MockBankingConfig } from './mock-banking-adapter';

export const BANKING_AA_CONSENT = 'BANKING.AA_CONSENT';
export const MOCK_AA_PROVIDER = 'MOCK_AA';

export interface MockAaConfig {
  simulateError?: 'TIMEOUT' | 'RATE_LIMIT' | 'AUTH_FAILURE' | 'BAD_REQUEST' | 'NONE';
  /** What a POLL returns. Default COMPLETED. */
  pollResult?: MockBankingConfig['pollResult'];
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Input = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CREATE_CONSENT'),
    requestId: z.string().min(1),
    customerMobile: z.string().regex(/^\+?\d{10,15}$/),
    rangeFrom: day,
    rangeTo: day,
    expiresAt: z.string().min(1),
  }),
  z.object({ action: z.literal('FETCH'), vendorRef: z.string().min(1), analysisId: z.string().min(1) }),
  z.object({ action: z.literal('POLL'), vendorReference: z.string().min(1) }),
]);

// ── Callback wire format (simulated, in the ReBIT consent-notification spirit; replace with the chosen provider's documented one) ──────
const Callback = z.object({
  consentHandle: z.string().min(1).max(200),
  consentStatus: z.enum(['PENDING', 'ACTIVE', 'REJECTED', 'EXPIRED', 'REVOKED', 'PAUSED']),
});
const CALLBACK_STATUS: Record<
  z.infer<typeof Callback>['consentStatus'],
  AaConsentStatusEvent['status'] | null
> = {
  PENDING: 'PENDING',
  ACTIVE: 'APPROVED',
  REJECTED: 'REJECTED',
  // A consent the customer revoked, or that ran out, can no longer be used to fetch.
  EXPIRED: 'EXPIRED',
  REVOKED: 'EXPIRED',
  // Not a decision this CRM acts on: left unrecognised, so it is audited and changes nothing.
  PAUSED: null,
};

/** The one mapping from a provider callback to a consent status. null for anything not recognised (the caller changes nothing). */
export function toAaConsentEvent(raw: unknown): AaConsentStatusEvent | null {
  const parsed = Callback.safeParse(raw);
  if (!parsed.success) return null;
  const status = CALLBACK_STATUS[parsed.data.consentStatus];
  return status ? { vendorRef: parsed.data.consentHandle, status } : null;
}

const SIMULATED_THROWS: Record<string, string> = {
  TIMEOUT: 'ETIMEDOUT connecting to vendor',
  RATE_LIMIT: '429 Too Many Requests',
  AUTH_FAILURE: '401 Unauthorized',
  BAD_REQUEST: '400 Bad Request',
};

const ref = (prefix: string, tenantId: string | undefined, id: string) =>
  `${prefix}_${crypto.createHash('sha256').update(`${tenantId}:${id}`).digest('hex').slice(0, 24)}`;

export class MockAaAdapter implements BaseAdapter<MockAaConfig> {
  readonly providerId = MOCK_AA_PROVIDER;
  readonly simulated = true;
  readonly supportedCapabilities = [BANKING_AA_CONSENT] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX'];

  constructor(private readonly nodeEnv: () => string | undefined = () => process.env.NODE_ENV) {}

  validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
    return typeof config === 'object' && config !== null
      ? { valid: true }
      : { valid: false, errors: ['config must be an object'] };
  }

  async checkHealth(_config: MockAaConfig, _credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const refused = this.nodeEnv() === 'production';
    return {
      healthy: !refused,
      latencyMs: 0,
      message: refused
        ? 'The simulated Account Aggregator provider is not allowed in production.'
        : 'Simulated Account Aggregator provider',
      checkedAt: new Date().toISOString(),
      statusCode: refused ? 500 : 200,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: MockAaConfig,
    _credentials: ResolvedCredentials,
    metadata: AdapterCallContext,
  ): Promise<AdapterResult<TOutput>> {
    const meta = (httpStatus: number, externalTransactionId?: string) => ({
      provider: this.providerId,
      capability,
      environment: metadata.environment ?? ('SANDBOX' as const),
      durationMs: 0,
      httpStatus,
      ...(externalTransactionId ? { externalTransactionId } : {}),
    });
    const fail = (
      code: string,
      message: string,
      retryable: boolean,
      httpStatus: number,
    ): AdapterResult<TOutput> => ({
      success: false,
      error: { code, message, retryable },
      metadata: meta(httpStatus),
    });

    if (this.nodeEnv() === 'production' || metadata.environment === 'PRODUCTION') {
      return fail(
        'INTERNAL_ERROR',
        'The simulated Account Aggregator provider is not allowed in production.',
        false,
        500,
      );
    }
    if (capability !== BANKING_AA_CONSENT) {
      return fail(
        'VALIDATION_ERROR',
        `Capability ${capability} is not supported by ${this.providerId}.`,
        false,
        422,
      );
    }
    const parsed = Input.safeParse(input);
    if (!parsed.success)
      return fail('VALIDATION_ERROR', 'Account Aggregator input is not valid.', false, 422);

    try {
      const thrown = config?.simulateError && SIMULATED_THROWS[config.simulateError];
      if (thrown) throw new Error(thrown);
      const p = parsed.data;
      if (p.action === 'CREATE_CONSENT') {
        // Deterministic per request, so a retried create gets the same handle (the vendor-ref unique index catches duplicates).
        const vendorRef = ref('maa', metadata.tenantId, p.requestId);
        return { success: true, data: { vendorRef } as TOutput, metadata: meta(200, vendorRef) };
      }
      if (p.action === 'FETCH') {
        const vendorReference = ref('mfi', metadata.tenantId, `${p.vendorRef}:${p.analysisId}`);
        return {
          success: true,
          data: { status: 'SUBMITTED', vendorReference } as TOutput,
          metadata: meta(200, vendorReference),
        };
      }
      const outcome = toAnalysisOutcome(syntheticReport(p.vendorReference, config?.pollResult));
      if (!outcome) {
        return fail(
          'INTERNAL_ERROR',
          'The Account Aggregator provider returned a response that was not recognised.',
          false,
          502,
        );
      }
      return { success: true, data: outcome as TOutput, metadata: meta(200, outcome.vendorReference) };
    } catch (err) {
      const n = normalizeExternalError(err);
      return fail(n.code, n.message, n.retryable, n.httpStatus);
    }
  }
}
