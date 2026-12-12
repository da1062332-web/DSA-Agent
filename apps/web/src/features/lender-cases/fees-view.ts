// apps/web/src/features/lender-cases/fees-view.ts — owner: Devyani (P4-09).
// The small decisions the Fees card makes about how a row reads. Kept out of the component so they can be tested
// without rendering, the same arrangement as post-sanction-view.ts.
import type { LenderFee, LenderFeeStatus, Money } from './fees-api';

/**
 * Rupees, grouped the Indian way, always with paise.
 *
 * Written here rather than imported: the one exported formatter lives in features/applications (another lane's
 * folder), and crossing a feature boundary for three lines would couple this card to a file its owner may change.
 * Several features already keep their own for the same reason.
 */
export function formatFeeAmount(money: Money | null | undefined): string {
  if (!money) return '';
  const n = Number(money.amount);
  if (Number.isNaN(n)) return `${money.amount} ${money.currency}`;
  const formatted = n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return money.currency === 'INR' ? `₹${formatted}` : `${formatted} ${money.currency}`;
}

/** Chip colour. Overdue wins over the status, because that is the one thing the user has to act on. */
export function feeStatusColour(
  status: LenderFeeStatus,
  overdue: boolean,
): 'default' | 'success' | 'warning' | 'error' | 'info' {
  if (overdue) return 'error';
  switch (status) {
    case 'PAID':
      return 'success';
    case 'EXPECTED':
      return 'warning';
    case 'REFUNDED':
      return 'info';
    case 'WAIVED':
    default:
      return 'default';
  }
}

/** What the caption under a fee says. An expected fee reads by age, because that is what gets it chased. */
export function feeWhenLabel(fee: Pick<LenderFee, 'status' | 'paidOn' | 'recordedOn' | 'overdue'>): string {
  if (fee.paidOn) return `Paid ${fee.paidOn}`;
  if (fee.status === 'WAIVED') return 'Not needed by the banking partner';
  return fee.overdue ? `Unpaid since ${fee.recordedOn}` : `Recorded ${fee.recordedOn}`;
}

/** How many fees need chasing, for the badge on the card header. */
export function overdueFeeCount(fees: readonly LenderFee[]): number {
  return fees.filter((f) => f.overdue).length;
}

/** The statuses that must carry a payment date, mirroring the API and the column's CHECK. */
export function feeNeedsDate(status: LenderFeeStatus): boolean {
  return status === 'PAID' || status === 'REFUNDED';
}
