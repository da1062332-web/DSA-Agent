// packages/contracts/src/ports/fraud-vendor-port.ts — owner: Prathamesh (MOD-INT Integrations provides; added 2026-12-01, additive, Contracts
// section 15, P4-16). Lets the fraud check ask a connected fraud vendor (capability FRAUD.CHECK) for its view of an application, without reading the
// vendor adapter or the vault. It runs in the caller's transaction, finds the tenant's active FRAUD.CHECK connection and calls the adapter through
// the registry, so the production guard (no simulated provider, no development vault) applies to every call.
//
// What leaves: the applicant's name, mobile number, e-mail address and pincode, the product and the amount, and our own reference for the
// application: never a PAN, an Aadhaar number, a date of birth or a document. What comes back is a band and a count of signals, never text.
// Outcomes are classified, never guessed: a vendor that did not answer is ERROR and is never read as LOW.
import type { RequestContext, Tx } from '../kernel';
import type { FraudBand } from '../fraud';

export interface FraudVendorRequest {
  /** Our reference for the application: the vendor echoes it, and it is the idempotency key of the call. */
  applicationRef: string;
  customerName: string;
  mobile: string | null;
  email: string | null;
  pincode: string | null;
  productCategory: string;
  requestedAmount: string;
  correlationId: string;
}

export type FraudVendorError =
  'CONNECTION_UNUSABLE' | 'AUTHORISATION_REJECTED' | 'RATE_LIMITED' | 'UNAVAILABLE' | 'REJECTED_BY_VENDOR';

export type FraudVendorOutcome =
  /** The tenant has no active fraud vendor connection: only the internal checks run. */
  | { kind: 'NOT_CONFIGURED' }
  | { kind: 'ANSWERED'; provider: string; band: FraudBand; signalCount: number; reference: string | null }
  /** No usable answer. `retryable` says whether trying again can help (a timeout or a busy vendor), never that the application is fine. */
  | { kind: 'ERROR'; provider: string | null; reason: FraudVendorError; retryable: boolean };

export interface FraudVendorPort {
  /** Whether the tenant has an active fraud vendor connection for this runtime's environment. Reads no credential and calls no vendor. */
  isConfigured(tx: Tx, ctx: RequestContext): Promise<boolean>;
  check(tx: Tx, ctx: RequestContext, request: FraudVendorRequest): Promise<FraudVendorOutcome>;
}
