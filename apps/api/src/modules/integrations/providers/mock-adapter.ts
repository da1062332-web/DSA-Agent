// apps/api/src/modules/integrations/providers/mock-adapter.ts
// Module 28: Integration Management (MOD-INT) — Deterministic Mock Test Adapter

import type { AdapterResult, HealthCheckResult, IntegrationEnvironment } from '@dsa/contracts';
import type { BaseAdapter } from '../adapter';
import type { BureauPullOutput } from './bureau-adapter';
import type { ResolvedCredentials } from '../vault-port';

export interface MockConfig {
  simulateError?: 'TIMEOUT' | 'RATE_LIMIT' | 'AUTH_FAILURE' | 'NONE';
  simulatedLatencyMs?: number;
  /** STORAGE.DOC_OCR: the text the simulated reader returns. Invented; defaults to a synthetic PAN card. */
  simulatedOcrText?: string;
  /** LENDER.CASE_STATUS: the lender's own word for the status a simulated status read returns. Invented; defaults to "In Process". */
  simulatedLenderStatus?: string;
  /** LENDER.CASE_STATUS: when set, a simulated status read carries this question from the lender. */
  simulatedLenderQuery?: string;
  /** FRAUD.CHECK: the band a simulated fraud check answers (LOW, MEDIUM or HIGH). Invented; defaults to LOW. */
  simulatedFraudBand?: 'LOW' | 'MEDIUM' | 'HIGH';
}

export class MockTestAdapter implements BaseAdapter<MockConfig> {
  readonly providerId = 'MOCK';
  /** Invents every result: the registry refuses this adapter in production and for any PRODUCTION connection. */
  readonly simulated = true;
  readonly supportedCapabilities = [
    'MESSAGING.SMS',
    'MESSAGING.WHATSAPP',
    'MESSAGING.EMAIL',
    'VERIFICATION.PAN',
    'VERIFICATION.GST',
    'VERIFICATION.BANK',
    'BUREAU.SOFT_PULL',
    'STORAGE.DOC_SCAN',
    'STORAGE.DOC_OCR',
    'VERIFICATION.DIGILOCKER',
    'LENDER.CASE_STATUS',
    'FRAUD.CHECK',
  ] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];

  validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
    return { valid: true };
  }

  async checkHealth(config: MockConfig, _credentials: ResolvedCredentials): Promise<HealthCheckResult> {
    const latency = config?.simulatedLatencyMs ?? 5;
    if (config?.simulateError === 'AUTH_FAILURE') {
      return {
        healthy: false,
        latencyMs: latency,
        message: 'Mock provider simulated auth failure',
        checkedAt: new Date().toISOString(),
        statusCode: 401,
      };
    }

    return {
      healthy: true,
      latencyMs: latency,
      message: 'Mock test adapter running normally',
      checkedAt: new Date().toISOString(),
      statusCode: 200,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: MockConfig,
    _credentials: ResolvedCredentials,
    metadata: { correlationId: string; tenantId: string },
  ): Promise<AdapterResult<TOutput>> {
    const start = Date.now();
    const latency = config?.simulatedLatencyMs ?? 5;

    if (config?.simulateError === 'TIMEOUT') {
      return {
        success: false,
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'Mock provider simulated connection timeout.',
          retryable: true,
        },
        metadata: {
          provider: this.providerId,
          capability,
          environment: 'SANDBOX',
          durationMs: latency,
          httpStatus: 504,
        },
      };
    }

    if (config?.simulateError === 'RATE_LIMIT') {
      return {
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Mock provider simulated rate limit reached (429).',
          retryable: true,
        },
        metadata: {
          provider: this.providerId,
          capability,
          environment: 'SANDBOX',
          durationMs: latency,
          httpStatus: 429,
        },
      };
    }

    // A simulated text reading (P4-07). It never echoes the input: the input of this capability is a file.
    if (capability === 'STORAGE.DOC_OCR') {
      const text =
        config?.simulatedOcrText ??
        ['INCOME TAX DEPARTMENT', 'Permanent Account Number Card', 'ABCDE1234F', 'Name', 'ASHA RAO'].join(
          String.fromCharCode(10),
        );
      return {
        success: true,
        data: { text } as TOutput,
        metadata: {
          provider: this.providerId,
          capability,
          environment: 'SANDBOX',
          durationMs: latency,
          httpStatus: 200,
          externalTransactionId: `MOCK_TX_${Date.now()}`,
        },
      };
    }
    // A simulated DigiLocker document (P4-07): a tiny synthetic PDF. It never echoes the customer's authorisation.
    if (capability === 'VERIFICATION.DIGILOCKER') {
      const pdf = ['%PDF-1.4', '1 0 obj<</Type/Catalog>>endobj', 'trailer<</Root 1 0 R>>', '%%EOF', ''].join(
        String.fromCharCode(10),
      );
      return {
        success: true,
        data: { contentBase64: Buffer.from(pdf).toString('base64'), mimeType: 'application/pdf' } as TOutput,
        metadata: {
          provider: this.providerId,
          capability,
          environment: 'SANDBOX',
          durationMs: latency,
          httpStatus: 200,
          externalTransactionId: `MOCK_TX_${Date.now()}`,
        },
      };
    }
    // A simulated lender API (P4-11): the case is "accepted" under an invented reference, and a status read answers with what the config says. It
    // never echoes the input: the input of this capability is a submission package.
    if (capability === 'LENDER.CASE_STATUS') {
      const kind = (input as { kind?: unknown } | null)?.kind;
      const caseReference = String((input as { caseReference?: unknown } | null)?.caseReference ?? '');
      const data =
        kind === 'PUSH_CASE'
          ? {
              reference: `MOCK-${caseReference.replace(/[^A-Za-z0-9]/g, '').slice(-12) || 'CASE'}`,
              lenderStatus: 'Received',
            }
          : {
              lenderStatus: config?.simulatedLenderStatus ?? 'In Process',
              reasonText: null,
              query: config?.simulatedLenderQuery
                ? { text: config.simulatedLenderQuery, dueDate: null }
                : null,
            };
      return {
        success: true,
        data: data as TOutput,
        metadata: {
          provider: this.providerId,
          capability,
          environment: 'SANDBOX',
          durationMs: latency,
          httpStatus: 200,
          externalTransactionId: `MOCK_TX_${Date.now()}`,
        },
      };
    }
    // A simulated fraud check (P4-16): the band the config says, with a count of signals. It never echoes the input: the input of this capability is
    // a name, a mobile number and an e-mail address.
    if (capability === 'FRAUD.CHECK') {
      const band = config?.simulatedFraudBand ?? 'LOW';
      return {
        success: true,
        data: {
          band,
          signalCount: band === 'LOW' ? 0 : band === 'MEDIUM' ? 1 : 3,
          reference: `MOCK_FRAUD_${metadata.correlationId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`,
        } as TOutput,
        metadata: {
          provider: this.providerId,
          capability,
          environment: 'SANDBOX',
          durationMs: latency,
          httpStatus: 200,
          externalTransactionId: `MOCK_TX_${Date.now()}`,
        },
      };
    }
    // A simulated bureau report. It never echoes the input: the input of this capability is a PAN and a date of birth.
    if (capability === 'BUREAU.SOFT_PULL') {
      const simulated: BureauPullOutput = {
        outcome: 'SCORED',
        reportDate: null,
        summary: {
          score: 742,
          activeAccounts: 3,
          monthlyEmi: { amount: '18400.00', currency: 'INR' },
          maxDpd12m: 0,
          enquiries6m: 1,
        },
        vendorRef: `MOCK_BUREAU_${metadata.correlationId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`,
        unitCost: null,
      };
      return {
        success: true,
        data: simulated as TOutput,
        metadata: {
          provider: this.providerId,
          capability,
          environment: 'SANDBOX',
          durationMs: latency,
          httpStatus: 200,
          externalTransactionId: `MOCK_TX_${Date.now()}`,
        },
      };
    }

    // Any other capability: a bare acknowledgement. It never echoes the input (a message text and number, a PAN, a name): the integrations lane
    // close-out sweep (integration-guard-sweep.spec.ts) fails if any simulated adapter does.
    return {
      success: true,
      data: {
        mocked: true,
        capability,
        correlationId: metadata.correlationId,
      } as TOutput,
      metadata: {
        provider: this.providerId,
        capability,
        environment: 'SANDBOX',
        durationMs: latency,
        httpStatus: 200,
        externalTransactionId: `MOCK_TX_${Date.now()}`,
      },
    };
  }
}
