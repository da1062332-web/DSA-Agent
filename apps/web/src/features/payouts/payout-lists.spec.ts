// TEST-PAYLIST: which payouts wait for a person, which wait for the bank, and which are paid. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { formatPaidOn, splitPayouts } from './payout-lists';
import type { PayoutRequest } from './types';

const payout = (
  id: string,
  status: PayoutRequest['status'],
  paidOn: string | null = null,
): PayoutRequest => ({
  id,
  tenantId: 'ten_1',
  connectorId: 'con_1',
  origin: 'FINANCE',
  status,
  total: '2450.00',
  currency: 'INR',
  paymentRefMasked: null,
  paidOn,
  failureReason: null,
  submittedBy: 'usr_1',
  submittedAt: '2026-12-17T04:04:30.063+00:00',
  lockVersion: 0,
  createdAt: '2026-12-17T04:04:30.063+00:00',
  updatedAt: '2026-12-17T04:04:30.063+00:00',
});

describe('TEST-PAYLIST payout groups', () => {
  it('TEST-PAYLIST-01 a payout is in one group for its step, and a paid one is not lost when its payment is recorded', () => {
    const all = [
      payout('a', 'SUBMITTED'),
      payout('b', 'APPROVED'),
      payout('c', 'PAYMENT_RECORDED', '2026-12-17T04:20:06.965+00:00'),
      payout('d', 'CANCELLED'),
    ];
    const g = splitPayouts(all);
    expect(g.pendingApprovals.map((p) => p.id)).toEqual(['a']);
    expect(g.readyForPayment.map((p) => p.id)).toEqual(['b']);
    expect(g.paid.map((p) => p.id)).toEqual(['c']);
    // The register lists what is not paid yet, a cancelled request included; the paid one is only on the Payment Done tab.
    expect(g.open.map((p) => p.id)).toEqual(['a', 'b', 'd']);
    // The same payout, once its payment is recorded, leaves the waiting group and joins the paid one.
    const after = splitPayouts(
      all.map((p) => (p.id === 'b' ? { ...p, status: 'PAYMENT_RECORDED' as const } : p)),
    );
    expect(after.readyForPayment).toEqual([]);
    expect(after.paid.map((p) => p.id).sort()).toEqual(['b', 'c']);
    expect(after.open.map((p) => p.id)).toEqual(['a', 'd']);
  });

  it('TEST-PAYLIST-02 paid payouts are listed latest payment first, and one without a date goes last', () => {
    const g = splitPayouts([
      payout('old', 'PAYMENT_RECORDED', '2026-12-01T10:00:00.000+00:00'),
      payout('none', 'PAYMENT_RECORDED', null),
      payout('new', 'PAYMENT_RECORDED', '2026-12-17T04:20:06.965+00:00'),
    ]);
    expect(g.paid.map((p) => p.id)).toEqual(['new', 'old', 'none']);
  });

  it('TEST-PAYLIST-03 the paid day is shown in Indian time as day, month and year, and a missing or bad date as empty', () => {
    expect(formatPaidOn('2026-12-17T04:20:06.965+00:00')).toBe('17 Dec 2026');
    // 23:00 UTC on the 16th is already the 17th in India.
    expect(formatPaidOn('2026-12-16T23:00:00.000Z')).toBe('17 Dec 2026');
    expect(formatPaidOn(null)).toBe('');
    expect(formatPaidOn('not a date')).toBe('');
  });
});
