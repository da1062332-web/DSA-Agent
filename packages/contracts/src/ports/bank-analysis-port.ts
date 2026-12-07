// packages/contracts/src/ports/bank-analysis-port.ts — owner: Vaibhav (P4-15 bank-statement analysis). Added 2026-11-28 (additive).
// How the applications module reaches the bank-statement analysis vendor without importing the integrations module. Provided by
// integrations (bank-analysis-port.ts). Every result is already mapped by the adapter: money is whole paise as a decimal string and
// the only account detail is its last four digits. Nothing here carries a full account number, a vendor secret or a raw payload.
import type { RequestContext, Tx } from '../kernel';

export interface BankAnalysisSummaryData {
  periodFrom: string;
  periodTo: string;
  avgBalancePaise: string;
  avgSalaryPaise: string | null;
  emiDebitsPaise: string;
  bounceCount: number;
  cashDepositShare: string;
  accountLast4: string;
}

/** The provider's PDF report, when it sends one (P4-15 7.6.1). Already checked to be a PDF by the adapter; still scanned before it is kept. */
export interface BankAnalysisReportFile {
  fileName: string;
  contentBase64: string;
}

export type BankAnalysisProviderOutcome =
  | { status: 'SUBMITTED'; vendorReference: string }
  | {
      status: 'COMPLETED';
      vendorReference: string;
      summary: BankAnalysisSummaryData;
      report?: BankAnalysisReportFile;
    }
  | { status: 'FAILED'; vendorReference: string; failureCode: string };

export interface BankAnalysisPort {
  /**
   * Sends the statements to the tenant's active BANKING.ANALYSE provider. Returns the provider and its reference. Throws an AppError
   * when nothing was accepted: no active connection (422 VALIDATION_ERROR), a retryable vendor error (503 DEPENDENCY_UNAVAILABLE or
   * 429 RATE_LIMITED), or a permanent one (500 INTERNAL_ERROR, 422 VALIDATION_ERROR). An error is never a submitted analysis.
   */
  submit(
    tx: Tx,
    ctx: RequestContext,
    request: { analysisId: string; documentVersionIds: string[] },
  ): Promise<{ provider: string; vendorReference: string }>;

  /** Asks the provider for the result of a reference. Throws as submit does; an unrecognised answer is thrown, never a summary. */
  poll(
    tx: Tx,
    ctx: RequestContext,
    request: { provider: string; vendorReference: string },
  ): Promise<BankAnalysisProviderOutcome>;

  /**
   * The outcome carried by a stored, already-verified inbound webhook (inbound_webhook), mapped by the provider's adapter. null when
   * the webhook is not from a bank-analysis provider or its payload is not recognised (fail closed: the caller changes nothing).
   */
  webhookOutcome(
    tx: Tx,
    ctx: RequestContext,
    inboundWebhookId: string,
  ): Promise<{ provider: string; outcome: BankAnalysisProviderOutcome | null } | null>;
}
