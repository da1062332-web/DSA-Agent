// packages/contracts/src/ports/document-ocr-port.ts — owner: Prathamesh (MOD-INT Integrations provides; added 2026-12-01, additive,
// Contracts section 15, P4-07). Lets the documents module have the text of a PAN card or a bank statement page read by a vendor without
// reading the integration tables or the vendor adapters. Runs inside the caller's transaction. An Aadhaar image is NEVER sent through this
// port: the documents module refuses to, and masks an Aadhaar image in its own process.
//
// The port returns TEXT only. What is kept from it (a fixed list of masked fields) is decided and masked by the documents module; the text
// itself is never stored, logged or returned to a client. Reading is repeatable (nothing is changed at the vendor), so a timeout may be tried
// again, unlike a send.
import type { RequestContext, Tx } from '../kernel';

export type OcrMimeType = 'image/jpeg' | 'image/png' | 'application/pdf';

/** Why nothing was read: no usable connection, the vendor refused or limited the request, or the file could not be read. */
export type OcrNotReadReason =
  'NO_ACTIVE_CONNECTION' | 'CONNECTION_UNUSABLE' | 'PROVIDER_REFUSED' | 'RATE_LIMITED' | 'UNREADABLE';

export type OcrOutcome =
  /** The vendor read the file. `text` is what it saw, in reading order; it may be empty. */
  | { kind: 'TEXT'; provider: string; text: string }
  /** Known not read: it can be tried again later (or the file is unreadable). */
  | { kind: 'NOT_READ'; provider: string | null; reason: OcrNotReadReason }
  /** A timeout or a dropped connection: the vendor may or may not have read it. Safe to try again. */
  | { kind: 'UNKNOWN'; provider: string };

export interface OcrRequest {
  /** The file as stored. It goes to the vendor and nowhere else. */
  bytes: Uint8Array;
  mimeType: OcrMimeType;
  correlationId: string;
}

export interface DocumentOcrPort {
  /** True when the tenant has an ACTIVE connection that may serve this runtime. No vendor is called. */
  isConfigured(tx: Tx, ctx: RequestContext): Promise<boolean>;
  recognise(tx: Tx, ctx: RequestContext, request: OcrRequest): Promise<OcrOutcome>;
}
