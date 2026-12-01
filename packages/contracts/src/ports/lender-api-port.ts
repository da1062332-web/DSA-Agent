// packages/contracts/src/ports/lender-api-port.ts — owner: Prathamesh (MOD-INT Integrations provides; added 2026-12-01, additive, Contracts
// section 15, P4-11). Lets the lender API module push a case to a lender's partner API and ask it for a status, without reading the vendor adapter
// or the vault. Every method runs inside the caller's transaction. The credentials of a lender are never part of an answer.
//
// What leaves: a frozen submission package (the same ZIP a person would upload to the lender's portal) and the case's own reference. What comes
// back is classified, never guessed: a refusal, a timeout and a lender that does not know the case are different outcomes, and none of them is
// ever read as a status.
import type { RequestContext, Tx } from '../kernel';

export interface LenderApiPushRequest {
  /** Our reference for the case (the lender case id): the lender echoes it, and it is the idempotency key of the push. */
  caseReference: string;
  attemptNo: number;
  productCategory: string;
  /** sha256 of the ZIP, hex. */
  packageSha256: string;
  packageFileName: string;
  /** The frozen submission package. */
  packageZip: Uint8Array;
  correlationId: string;
}

export type LenderApiRefusal =
  | 'NO_ACTIVE_CONNECTION'
  | 'CONNECTION_UNUSABLE'
  | 'AUTHORISATION_REJECTED'
  | 'REJECTED_BY_LENDER'
  | 'RATE_LIMITED'
  | 'TOO_LARGE';

export type LenderApiPushOutcome =
  /** The lender took the case and gave its own reference. `lenderStatus` is the lender's word for the state it is in, when it said. */
  | { kind: 'ACCEPTED'; provider: string; reference: string; lenderStatus: string | null }
  /** Surely not taken. Retrying the same request will not help unless the reason is RATE_LIMITED. */
  | { kind: 'REFUSED'; provider: string | null; reason: LenderApiRefusal }
  /** A timeout or a dropped connection: the lender may or may not have the case. A retry is safe because the push is idempotent on the case reference. */
  | { kind: 'UNKNOWN'; provider: string };

export interface LenderApiStatus {
  /** The lender's own word for the status. */
  lenderStatus: string;
  reasonText: string | null;
  /** A question the lender asks, when the status is a query. */
  query: { text: string; dueDate: string | null } | null;
}

export type LenderApiStatusOutcome =
  | { kind: 'FOUND'; provider: string; status: LenderApiStatus }
  /** The lender has no case with this reference. */
  | { kind: 'NOT_FOUND'; provider: string }
  | { kind: 'UNAVAILABLE'; provider: string | null; reason: LenderApiRefusal }
  | { kind: 'UNKNOWN'; provider: string };

/** The signed parts of an inbound webhook, exactly as received. */
export interface LenderApiWebhookCheck {
  timestamp: string;
  rawBody: Uint8Array;
  signature: string;
}

/** A lender whose connection may serve this runtime right now, for the polling sweep. */
export interface LenderApiActiveConnection {
  connectionId: string;
  lenderId: string;
  /** How often the lender's open cases are asked about, in minutes. */
  pollIntervalMinutes: number;
}

export interface LenderApiPort {
  /** The tenant's connections that are ACTIVE for this runtime's environment and may serve it (a refused provider or foreign credential is left out). */
  listActive(tx: Tx, ctx: RequestContext): Promise<LenderApiActiveConnection[]>;
  /** True when the lender has an ACTIVE connection that may serve this runtime. No vendor is called. */
  isConfigured(tx: Tx, ctx: RequestContext, lenderId: string): Promise<boolean>;
  pushCase(
    tx: Tx,
    ctx: RequestContext,
    lenderId: string,
    request: LenderApiPushRequest,
  ): Promise<LenderApiPushOutcome>;
  fetchStatus(
    tx: Tx,
    ctx: RequestContext,
    lenderId: string,
    lenderReference: string,
    correlationId: string,
  ): Promise<LenderApiStatusOutcome>;
  /** Whether a webhook was signed with the connection's secret (from the vault). false for any failure to check: it never throws a reason. */
  verifyWebhook(
    tx: Tx,
    ctx: RequestContext,
    connectionId: string,
    check: LenderApiWebhookCheck,
  ): Promise<boolean>;
  /** Asks the lender's API whether it answers (the "test" button). Never throws for a vendor that is down. */
  test(
    tx: Tx,
    ctx: RequestContext,
    lenderId: string,
  ): Promise<{ healthy: boolean; message: string; latencyMs: number }>;
}
