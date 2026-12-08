// packages/contracts/src/ports/aa-consent-port.ts — owner: Vaibhav (task F-08 Account Aggregator consent). Added 2026-12-08 (additive).
// How the applications module reaches the Account Aggregator technical provider without importing the integrations module. Provided by
// integrations (aa-consent-port.ts). Nothing here carries the customer's AA handle, an account number, a vendor secret or fetched data.
import type { RequestContext, Tx } from '../kernel';
import type { BankAnalysisProviderOutcome } from './bank-analysis-port';

/** A consent status the provider reported in a verified callback. PENDING changes nothing. */
export interface AaConsentStatusEvent {
  vendorRef: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
}

export interface AaConsentPort {
  /**
   * Asks the tenant's active BANKING.AA_CONSENT provider to raise a one-time consent request to the application's primary customer for
   * the period. Returns the provider and its consent handle. Throws an AppError when nothing was raised: no active connection or no
   * mobile number for the customer (422 VALIDATION_ERROR), a retryable vendor error (503 or 429), or a permanent one.
   */
  createConsent(
    tx: Tx,
    ctx: RequestContext,
    request: {
      requestId: string;
      applicationId: string;
      rangeFrom: string;
      rangeTo: string;
      expiresAt: string;
    },
  ): Promise<{ provider: string; vendorRef: string }>;

  /**
   * Fetches the data of an APPROVED consent once and hands it to the provider's analysis. The caller checks the consent is APPROVED and
   * unexpired before it calls. Returns the analysis reference (usually SUBMITTED; the result then comes by poll). Throws as createConsent does.
   */
  fetchForAnalysis(
    tx: Tx,
    ctx: RequestContext,
    request: { provider: string; vendorRef: string; analysisId: string },
  ): Promise<BankAnalysisProviderOutcome>;

  /**
   * The consent status carried by a stored, already-verified inbound webhook, mapped by the provider's adapter. null when the webhook is
   * not from an AA provider; event null when its payload is not recognised (fail closed: the caller changes nothing).
   */
  webhookEvent(
    tx: Tx,
    ctx: RequestContext,
    inboundWebhookId: string,
  ): Promise<{ provider: string; event: AaConsentStatusEvent | null } | null>;
}
