// packages/contracts/src/ports/post-sanction-port.ts — owner: Devyani (MOD-SND, P4-10).
//
// How a lender status feed reaches post-sanction state without reaching into MOD-SND's tables. P1-07's morning
// sheet and P4-11's API both end at the same place: a bank says the mandate registered, the agreement was signed,
// or a condition is cleared, and that has to land through the service so the audit row, the outbox event and the
// rules are identical to a person doing it on the tab.
//
// Every method takes the caller's transaction. A feed that opened its own would take a second pooled connection
// while the import still holds row locks: not atomic with the batch, and able to deadlock against it. That is the
// same mistake found in voidTranche during P1-07 and the reason recordTrancheInTx exists.
import type { RequestContext, Tx } from '../kernel';
import type { MandateStatus, EsignStatus } from '../post-sanction';

export interface PostSanctionPort {
  /**
   * Marks one open condition met, matched on the bank's own wording for the sanction.
   *
   * Returns null when nothing matches, rather than throwing: an unrecognised line in a bank's sheet is an exception
   * row for a person to read, not a failed import.
   */
  markConditionMetByText(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
    conditionText: string,
  ): Promise<{ conditionId: string } | null>;

  /** Records mandate state from a feed. The reference is the bank's or NPCI's, never an account number. */
  setMandateState(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
    input: { status: MandateStatus; reference?: string | null },
  ): Promise<void>;

  /** Records e-signature state from a feed. SIGNED carries its completion time; the service sets it. */
  setEsignState(tx: Tx, ctx: RequestContext, sanctionId: string, status: EsignStatus): Promise<void>;

  /**
   * How many items are still open and past their due day, for a case's badge and for the overdue sweep's report.
   * Counted on calendar days, so an item due today is not late.
   */
  countOverdue(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
  ): Promise<{ conditions: number; documents: number }>;
}
