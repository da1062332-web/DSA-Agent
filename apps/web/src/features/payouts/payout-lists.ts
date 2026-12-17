// The three groups the Payouts page works from (owner: Bhushan; project owner's request 2026-12-17). A payout waits for a second person
// (SUBMITTED), then for the bank payment (APPROVED), then is paid (PAYMENT_RECORDED). The payment tab listed only the middle group, so a
// payout vanished from it the moment its payment was recorded and nothing on the page said it was done.
import type { PayoutRequest } from './types';

export function splitPayouts(requests: readonly PayoutRequest[]): {
  /** Every request that is not paid yet: the register tab lists these, and the paid ones are on the Payment Done tab. */
  open: PayoutRequest[];
  pendingApprovals: PayoutRequest[];
  readyForPayment: PayoutRequest[];
  /** Paid payouts, the latest payment first. */
  paid: PayoutRequest[];
} {
  return {
    open: requests.filter((r) => r.status !== 'PAYMENT_RECORDED'),
    pendingApprovals: requests.filter((r) => r.status === 'SUBMITTED'),
    readyForPayment: requests.filter((r) => r.status === 'APPROVED'),
    paid: requests
      .filter((r) => r.status === 'PAYMENT_RECORDED')
      .sort((a, b) => (b.paidOn ?? '').localeCompare(a.paidOn ?? '')),
  };
}

/** The day a payment was made, as "17 Dec 2026"; empty when there is no date. */
export function formatPaidOn(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}
