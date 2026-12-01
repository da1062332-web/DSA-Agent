// packages/contracts/src/ports/connector-payout-account-port.ts — owner: Devyani — added 2026-12-01 (P3-04, additive, Contracts §15).
//
// Consumer: the finance module, which writes the NEFT bulk-payment file a DSA uploads to its corporate bank portal.
// The bank pays whatever account number is in that file, so a wrong one sends a partner's commission to a stranger
// and a missing one has to stop the batch. The beneficiary details live in `connector_bank_account`, which belongs to
// origination/connectors; finance never reads that table and asks through this port.
//
// Implemented by origination/connectors (owner: Bhushan). The account number is encrypted at rest, so the
// implementation decrypts it for the duration of the call and audits having done so.
import type { RequestContext, Tx } from '../kernel';

/** The three fields a bank file row needs about a payee. Nothing else about the connector belongs here. */
export interface ConnectorPayoutAccount {
  /** The name on the account, which the bank matches against the account number. Never the connector's display name. */
  accountHolderName: string;
  /** Decrypted, and only for as long as the file is being built. Never logged, never put in an audit payload. */
  accountNumber: string;
  ifscCode: string;
}

export interface ConnectorPayoutAccountPort {
  /**
   * Inside the caller's transaction. The connector's ACTIVE bank account, or null when it has none, when the one it
   * has is not yet approved, or when the connector is unknown in the caller's tenant — the three cases a caller has
   * to treat alike, because none of them yields an account it may pay.
   *
   * Null is the honest answer and the caller's cue to refuse the batch. An implementation never substitutes a
   * placeholder account number or IFSC: a syntactically valid IFSC that belongs to nobody is worse than no file.
   */
  getActiveAccount(tx: Tx, ctx: RequestContext, connectorId: string): Promise<ConnectorPayoutAccount | null>;
}
