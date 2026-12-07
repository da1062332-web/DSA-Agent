// apps/api/src/modules/integrations/providers/mock-adapter.ts
// Module 28: Integration Management (MOD-INT) — Deterministic Mock Test Adapter

import {
  maskAccountNumber,
  maskPan,
  type AdapterResult,
  type HealthCheckResult,
  type IntegrationEnvironment,
} from '@dsa/contracts';
import type { BaseAdapter } from '../adapter';
import { GSTIN_PATTERN, maskGstin } from '../masking';
import { nameMatchScore } from '../name-match';
import type { BureauPullOutput } from './bureau-adapter';
import type { KycCheckOutput, KycOutcome, KycReason } from './karza-adapter';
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
  /** VERIFICATION.PAN / .GST / .BANK: the name the simulated record holds, compared with the name asked for. Invented; defaults to RAJESH SHARMA. */
  simulatedHolderName?: string;
}

/** The name the simulated PAN, GST and bank records hold. Synthetic. */
const DEFAULT_SIMULATED_HOLDER = 'RAJESH SHARMA';
/** The lowest name-match score that counts as a match, as the Karza adapter's default. */
const SIMULATED_MIN_MATCH = 80;

const KYC_SUBJECT: Record<string, string> = {
  'VERIFICATION.PAN': 'PAN',
  'VERIFICATION.GST': 'GSTIN',
  'VERIFICATION.BANK': 'Bank account',
};
const KYC_PHRASE: Record<KycOutcome, string> = {
  VERIFIED: 'verified (simulated)',
  MISMATCH: 'did not match (simulated)',
  FAILED: 'could not be verified (simulated)',
  ERROR: 'check failed (simulated)',
};

/**
 * A simulated PAN, GST or penny-drop answer in the shape the Karza adapter returns (DEF-28), so the verification workbench can be tested
 * locally. Deterministic, and it never echoes the input: only the masked identifier and a score leave it. The rules, for testers:
 *   - an identifier that does not have the right format: FAILED, ID_INVALID (stored as INCONCLUSIVE);
 *   - a PAN or GSTIN whose four-digit block is 0000, or an account number ending in 0000: FAILED (NOT_FOUND, GST_NOT_ACTIVE or
 *     BANK_TXN_FAILED), stored as INCONCLUSIVE;
 *   - otherwise found; with a name asked for, it is compared with the simulated holder (RAJESH SHARMA unless configured): a score of 80
 *     or more is VERIFIED, less is MISMATCH (stored as REJECTED, NAME_MISMATCH). No name asked for: VERIFIED with no score.
 */
function simulatedKycCheck(
  capability: string,
  input: unknown,
  config: MockConfig,
  reference: string,
): KycCheckOutput {
  const raw = (input ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const name = text(raw.name);
  let masked = '***';
  let failure: KycReason | null = null;

  if (capability === 'VERIFICATION.BANK') {
    const account = text(raw.accountNumber).replace(/[\s-]/g, '');
    const ifsc = text(raw.ifsc).toUpperCase();
    if (!/^[0-9]{9,18}$/.test(account) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) failure = 'ID_INVALID';
    else {
      masked = maskAccountNumber(account);
      if (account.endsWith('0000')) failure = 'BANK_TXN_FAILED';
    }
  } else {
    const id = text(raw.idNumber).toUpperCase();
    const isPan = capability === 'VERIFICATION.PAN';
    const valid = isPan ? /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(id) : GSTIN_PATTERN.test(id);
    if (!valid) failure = 'ID_INVALID';
    else {
      masked = isPan ? maskPan(id) : maskGstin(id);
      const digits = isPan ? id.slice(5, 9) : id.slice(7, 11);
      if (digits === '0000') failure = isPan ? 'NOT_FOUND' : 'GST_NOT_ACTIVE';
    }
  }

  let outcome: KycOutcome;
  let reason: KycReason | null = failure;
  let score: number | null = null;
  if (failure) outcome = 'FAILED';
  else if (name === '') outcome = 'VERIFIED';
  else {
    score = nameMatchScore(name, config?.simulatedHolderName ?? DEFAULT_SIMULATED_HOLDER);
    outcome = score >= SIMULATED_MIN_MATCH ? 'VERIFIED' : 'MISMATCH';
    if (outcome === 'MISMATCH') reason = 'NAME_MISMATCH';
  }

  const verificationResult =
    outcome === 'VERIFIED' ? 'VERIFIED' : outcome === 'MISMATCH' ? 'REJECTED' : 'INCONCLUSIVE';
  const subject = KYC_SUBJECT[capability] ?? 'Identifier';
  return {
    outcome,
    verificationResult,
    verified: outcome === 'VERIFIED',
    matchScore: score,
    identifierMasked: masked,
    referenceId: reference,
    reason,
    details: {},
    minimalResult: {
      statusDescription: `${subject} ${KYC_PHRASE[outcome]}${reason ? `: ${reason}` : ''}`,
      ...(score !== null ? { nameMatchScore: score } : {}),
      maskedIdentifier: masked,
      discrepancies: reason ? [reason] : [],
      providerReference: reference,
    },
  };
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

    // A simulated PAN, GST or penny-drop answer (DEF-28). It never echoes the input: only a masked identifier and a score.
    if (
      capability === 'VERIFICATION.PAN' ||
      capability === 'VERIFICATION.GST' ||
      capability === 'VERIFICATION.BANK'
    ) {
      const reference = `MOCK_KYC_${metadata.correlationId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`;
      return {
        success: true,
        data: simulatedKycCheck(capability, input, config, reference) as TOutput,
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
