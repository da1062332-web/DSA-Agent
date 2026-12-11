// packages/contracts/src/ports/pincode-directory-port.ts — owner: Dipanshu (MOD-CFG provides from the P4-06 pincode master; leads,
// customers, collateral, branches and partner sign-up consume). Lets a module ask whether a pincode is a real Indian pincode, on the
// India Post list (master_data_item, dataset pincodes), without reading the platform's tables. Runs inside the caller's transaction.
import { AppError, type Tx } from '../kernel';

export interface PincodeDirectoryPort {
  /**
   * true: the pincode is on the official list. false: it is not. null: the official list is not loaded in this database (a test or
   * local database holds only the sample rows), so nothing can be said and the caller must not refuse the pincode.
   */
  isKnown(tx: Tx, pincode: string): Promise<boolean | null>;
}

/**
 * Refuses (422 VALIDATION_ERROR, issue UNKNOWN_PINCODE) a six-digit pincode that is not on the India Post list. An empty value, a
 * missing port and a database without the official list all pass: the format check stays the caller's, and a form never blocks on
 * a list that is not there.
 */
export async function assertKnownPincode(
  port: PincodeDirectoryPort | undefined,
  tx: Tx,
  pincode: string | null | undefined,
  field = 'pincode',
): Promise<void> {
  const code = pincode?.trim();
  if (!port || !code) return;
  if ((await port.isKnown(tx, code)) === false) {
    throw AppError.of('VALIDATION_ERROR', 'Not a valid Indian pincode.', [
      { field, issue: 'UNKNOWN_PINCODE' },
    ]);
  }
}
