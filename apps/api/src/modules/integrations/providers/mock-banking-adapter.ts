// apps/api/src/modules/integrations/providers/mock-banking-adapter.ts — owner: Vaibhav (P4-15 bank-statement analysis, 7.3)
// Simulated bank-statement analysis vendor for capability BANKING.ANALYSE. The real vendor (Perfios, Finbox or ScoreMe type) is an
// open decision (checklist 7.8.2), so this adapter only fixes the asynchronous shape every such vendor has:
//   SUBMIT  send the statement document versions, get back a vendor reference and status SUBMITTED (nothing is analysed yet);
//   POLL    ask for the result of a vendor reference: still SUBMITTED, COMPLETED with a summary, or FAILED with a fixed code.
// The same result also arrives as a signed webhook (inbound-webhooks.ts, v1=HMAC(secret, timestamp.raw)); buildMockWebhook makes
// one for local runs. Both paths go through toAnalysisOutcome, so the stored shape is identical however the result arrives.
//
// Data handling. A vendor report names the full account number; the outcome keeps only its last four digits (account_last4 in
// migration 0106) and never copies any other account field out. Money is whole paise as a decimal string.
//
// Fail closed. Thrown errors go through normalizeExternalError. A retryable error is success: false and never a COMPLETED result;
// a response this file does not recognise is an error, never a summary.
//
// Production. The adapter is `simulated`, so the registry refuses it under NODE_ENV=production and for PRODUCTION connections; it
// also refuses on its own, so it cannot run in production even if called without the registry.

import crypto from 'node:crypto';
import type { AdapterResult, HealthCheckResult, IntegrationEnvironment } from '@dsa/contracts';
import { z } from 'zod';
import { normalizeExternalError, type AdapterCallContext, type BaseAdapter } from '../adapter';
import type { ResolvedCredentials } from '../vault-port';

export const BANKING_ANALYSE = 'BANKING.ANALYSE';
export const MOCK_BANKING_PROVIDER = 'MOCK_BANKING';

/** Fixed failure codes, so a failure can be stored and shown without carrying vendor text or personal data. */
export const BANK_ANALYSIS_FAILURE_CODES = [
  'STATEMENT_UNREADABLE',
  'PASSWORD_PROTECTED',
  'PERIOD_TOO_SHORT',
  'UNSUPPORTED_BANK',
  'UNRECOGNIZED_RESPONSE',
] as const;
export type BankAnalysisFailureCode = (typeof BANK_ANALYSIS_FAILURE_CODES)[number];

export type BankAnalysisInput =
  | { action: 'SUBMIT'; analysisId: string; documentVersionIds: string[] }
  | { action: 'POLL'; vendorReference: string };

export interface BankAnalysisSummary {
  periodFrom: string;
  periodTo: string;
  avgBalancePaise: string;
  avgSalaryPaise: string | null;
  emiDebitsPaise: string;
  bounceCount: number;
  cashDepositShare: string;
  accountLast4: string;
}

export type BankAnalysisOutcome =
  | { status: 'SUBMITTED'; vendorReference: string }
  | {
      status: 'COMPLETED';
      vendorReference: string;
      summary: BankAnalysisSummary;
      report?: { fileName: string; contentBase64: string };
    }
  | { status: 'FAILED'; vendorReference: string; failureCode: BankAnalysisFailureCode };

export interface MockBankingConfig {
  /** Throw this error from the "vendor", to exercise normalizeExternalError. */
  simulateError?: 'TIMEOUT' | 'RATE_LIMIT' | 'AUTH_FAILURE' | 'BAD_REQUEST' | 'NONE';
  /** What a POLL returns. Default COMPLETED. */
  pollResult?: 'PENDING' | 'COMPLETED' | 'FAILED' | 'GARBLED';
}

// ── Vendor wire format (simulated; replace with the chosen vendor's documented one) ─────────────────────────────────────────────
const VendorReport = z.object({
  reference: z.string().min(1),
  state: z.enum(['PROCESSING', 'DONE', 'ERROR']),
  errorCode: z.string().optional(),
  /** The vendor's PDF report, base64. At most about 7.5 MB of file. */
  reportPdf: z.string().max(10_000_000).optional(),
  report: z
    .object({
      accountNumber: z.string().regex(/^\d{9,18}$/),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      averageBalance: z.string().regex(/^\d+(\.\d{1,2})?$/),
      averageSalary: z
        .string()
        .regex(/^\d+(\.\d{1,2})?$/)
        .nullable(),
      emiDebits: z.string().regex(/^\d+(\.\d{1,2})?$/),
      bounces: z.number().int().min(0),
      cashDepositPercent: z.number().min(0).max(100),
    })
    .optional(),
});
export type VendorReport = z.infer<typeof VendorReport>;

/** Rupees as a decimal string ("42300.50") to whole paise as a decimal string ("4230050"), with no floating point. */
export function rupeesToPaise(rupees: string): string {
  const [whole, frac = ''] = rupees.split('.');
  return (BigInt(whole!) * 100n + BigInt((frac + '00').slice(0, 2))).toString();
}

const VENDOR_FAILURES: Record<string, BankAnalysisFailureCode> = {
  UNREADABLE: 'STATEMENT_UNREADABLE',
  ENCRYPTED: 'PASSWORD_PROTECTED',
  SHORT_PERIOD: 'PERIOD_TOO_SHORT',
  BANK_NOT_SUPPORTED: 'UNSUPPORTED_BANK',
};

/**
 * The one mapping from a vendor report (polled or webhook) to what is stored. Returns null for anything not recognised, so the
 * caller treats it as an error. Only the last four account digits leave this function.
 */
export function toAnalysisOutcome(raw: unknown): BankAnalysisOutcome | null {
  const parsed = VendorReport.safeParse(raw);
  if (!parsed.success) return null;
  const v = parsed.data;
  if (v.state === 'PROCESSING') return { status: 'SUBMITTED', vendorReference: v.reference };
  if (v.state === 'ERROR') {
    return {
      status: 'FAILED',
      vendorReference: v.reference,
      failureCode: VENDOR_FAILURES[v.errorCode ?? ''] ?? 'UNRECOGNIZED_RESPONSE',
    };
  }
  if (!v.report || v.report.from > v.report.to) return null;
  const r = v.report;
  // A report that is not a PDF is dropped, never the summary: the analysis still completes without a stored report.
  const pdf = v.reportPdf ? Buffer.from(v.reportPdf, 'base64') : null;
  const report =
    pdf && pdf.length > 0 && pdf.subarray(0, 5).toString('latin1') === '%PDF-'
      ? { report: { fileName: `bank-analysis-${v.reference}.pdf`, contentBase64: pdf.toString('base64') } }
      : {};
  return {
    ...report,
    status: 'COMPLETED',
    vendorReference: v.reference,
    summary: {
      periodFrom: r.from,
      periodTo: r.to,
      avgBalancePaise: rupeesToPaise(r.averageBalance),
      avgSalaryPaise: r.averageSalary === null ? null : rupeesToPaise(r.averageSalary),
      emiDebitsPaise: rupeesToPaise(r.emiDebits),
      bounceCount: r.bounces,
      cashDepositShare: r.cashDepositPercent.toFixed(2),
      accountLast4: r.accountNumber.slice(-4),
    },
  };
}

/** A minimal synthetic PDF (no personal data) that stands in for the vendor's report. */
const SYNTHETIC_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
).toString('base64');

/**
 * A deterministic synthetic report for a reference (the full account number is synthetic and is dropped by toAnalysisOutcome). Also the
 * simulated Account Aggregator's analysis result (F-08, mock-aa-adapter.ts), so both mocks answer a poll the same way.
 */
export function syntheticReport(reference: string, result: MockBankingConfig['pollResult']): unknown {
  if (result === 'GARBLED') return { reference, state: 'DONE' };
  if (result === 'PENDING') return { reference, state: 'PROCESSING' };
  if (result === 'FAILED') return { reference, state: 'ERROR', errorCode: 'ENCRYPTED' };
  return {
    reference,
    state: 'DONE',
    reportPdf: SYNTHETIC_PDF,
    report: {
      accountNumber: '000011114567',
      from: '2026-05-01',
      to: '2026-10-31',
      averageBalance: '42300.00',
      averageSalary: '85000.00',
      emiDebits: '12500.00',
      bounces: 3,
      cashDepositPercent: 7.5,
    },
  };
}

/** A signed webhook as the mock vendor would send it, for local runs and tests: headers and the exact raw body that was signed. */
export function buildMockWebhook(
  secret: string,
  report: unknown,
  now: Date,
  webhookId = `whk_${crypto.randomUUID()}`,
): { raw: string; headers: Record<string, string> } {
  const raw = JSON.stringify(report);
  const timestamp = Math.floor(now.getTime() / 1000).toString();
  const signature = `v1=${crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex')}`;
  return {
    raw,
    headers: {
      'X-Webhook-Id': webhookId,
      'X-Webhook-Timestamp': timestamp,
      'X-Webhook-Signature': signature,
    },
  };
}

const SubmitInput = z.object({
  action: z.literal('SUBMIT'),
  analysisId: z.string().min(1),
  documentVersionIds: z.array(z.string().min(1)).min(1).max(24),
});
const PollInput = z.object({ action: z.literal('POLL'), vendorReference: z.string().min(1) });
const Input = z.discriminatedUnion('action', [SubmitInput, PollInput]);

const SIMULATED_THROWS: Record<string, string> = {
  TIMEOUT: 'ETIMEDOUT connecting to vendor',
  RATE_LIMIT: '429 Too Many Requests',
  AUTH_FAILURE: '401 Unauthorized',
  BAD_REQUEST: '400 Bad Request',
};

export class MockBankingAdapter implements BaseAdapter<MockBankingConfig> {
  readonly providerId = MOCK_BANKING_PROVIDER;
  readonly simulated = true;
  readonly supportedCapabilities = [BANKING_ANALYSE] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX'];

  constructor(private readonly nodeEnv: () => string | undefined = () => process.env.NODE_ENV) {}

  validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
    return typeof config === 'object' && config !== null
      ? { valid: true }
      : { valid: false, errors: ['config must be an object'] };
  }

  async checkHealth(
    _config: MockBankingConfig,
    _credentials: ResolvedCredentials,
  ): Promise<HealthCheckResult> {
    const refused = this.nodeEnv() === 'production';
    return {
      healthy: !refused,
      latencyMs: 0,
      message: refused
        ? 'The simulated banking provider is not allowed in production.'
        : 'Simulated banking provider',
      checkedAt: new Date().toISOString(),
      statusCode: refused ? 500 : 200,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: MockBankingConfig,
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
        'The simulated banking provider is not allowed in production.',
        false,
        500,
      );
    }
    if (capability !== BANKING_ANALYSE) {
      return fail(
        'VALIDATION_ERROR',
        `Capability ${capability} is not supported by ${this.providerId}.`,
        false,
        422,
      );
    }
    const parsed = Input.safeParse(input);
    if (!parsed.success) return fail('VALIDATION_ERROR', 'Bank analysis input is not valid.', false, 422);

    try {
      const thrown = config?.simulateError && SIMULATED_THROWS[config.simulateError];
      if (thrown) throw new Error(thrown);

      let outcome: BankAnalysisOutcome | null;
      if (parsed.data.action === 'SUBMIT') {
        // Deterministic per analysis, so a retried submit gets the same reference (the vendor-reference unique index catches dupes).
        const ref = `mbk_${crypto.createHash('sha256').update(`${metadata.tenantId}:${parsed.data.analysisId}`).digest('hex').slice(0, 24)}`;
        outcome = { status: 'SUBMITTED', vendorReference: ref };
      } else {
        outcome = toAnalysisOutcome(syntheticReport(parsed.data.vendorReference, config?.pollResult));
      }
      // INTERNAL_ERROR, not a retryable code: an answer this file cannot read is a permanent failure, never a summary.
      if (!outcome)
        return fail(
          'INTERNAL_ERROR',
          'The banking provider returned a response that was not recognised.',
          false,
          502,
        );
      return { success: true, data: outcome as TOutput, metadata: meta(200, outcome.vendorReference) };
    } catch (err) {
      const n = normalizeExternalError(err);
      return fail(n.code, n.message, n.retryable, n.httpStatus);
    }
  }
}
