// packages/contracts/src/ports/digilocker-port.ts — owner: Prathamesh (MOD-INT Integrations provides; added 2026-12-01, additive,
// Contracts section 15, P4-07). Lets the documents module fetch a document a customer issued to DigiLocker, with the customer's own
// authorisation, without reading the integration tables or the vendor adapter. Runs inside the caller's transaction.
//
// The authorisation (`authorizationRef`) is a secret of the customer: it goes to DigiLocker and nowhere else, is never stored or logged, and
// is never part of an error. The customer's redirect to DigiLocker, and the callback that yields this authorisation, are not part of this
// port. The file that comes back is NOT trusted: the documents module scans it and stores it exactly like an upload.
import type { RequestContext, Tx } from '../kernel';

export type DigiLockerNotFetchedReason =
  | 'NO_ACTIVE_CONNECTION'
  | 'CONNECTION_UNUSABLE'
  | 'AUTHORISATION_REJECTED'
  | 'DOCUMENT_NOT_FOUND'
  | 'PROVIDER_REFUSED'
  | 'RATE_LIMITED';

export type DigiLockerOutcome =
  | { kind: 'FETCHED'; provider: string; bytes: Uint8Array; mimeType: string }
  | { kind: 'NOT_FETCHED'; provider: string | null; reason: DigiLockerNotFetchedReason }
  /** A timeout or a dropped connection. Reading is repeatable, so the caller may try again. */
  | { kind: 'UNKNOWN'; provider: string };

export interface DigiLockerFetch {
  /** The uri DigiLocker issued for the document. */
  documentUri: string;
  /** The customer's authorisation. A secret. */
  authorizationRef: string;
  correlationId: string;
}

export interface DigiLockerPort {
  /** True when the tenant has an ACTIVE connection that may serve this runtime. No vendor is called. */
  isConfigured(tx: Tx, ctx: RequestContext): Promise<boolean>;
  fetchDocument(tx: Tx, ctx: RequestContext, request: DigiLockerFetch): Promise<DigiLockerOutcome>;
}
