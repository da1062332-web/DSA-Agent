// packages/contracts/src/ports/lender-pack-port.ts — owner: Prathamesh (the lender API connector, P4-11), implemented beside the lender pack
// download in origination/applications (Dipanshu's pack builder). Added 2026-12-01, additive, Contracts section 15.
// Lets the lender API module get the ZIP of the documents a lender case's FROZEN submission package lists, the same bytes the pack download
// streams, without reading documents or the document store. The builder's own checks apply: a package that is not frozen, a manifest altered
// after it was built, a file that is gone or whose bytes no longer match are refused with an AppError, and each document version read gets an
// access-log row and the download is audited, in the caller's transaction.
import type { RequestContext, Tx } from '../kernel';

export interface LenderPackFiles {
  packageId: string;
  manifestSha256: string;
  zip: Uint8Array;
  /** The names of the files inside the ZIP, in order. */
  names: string[];
}

export interface LenderPackPort {
  /** NOT_FOUND when the case is not visible to the caller; INVALID_STATE or CONTENT_HASH_MISMATCH as the pack download answers. */
  buildPack(tx: Tx, ctx: RequestContext, lenderCaseId: string): Promise<LenderPackFiles>;
}
