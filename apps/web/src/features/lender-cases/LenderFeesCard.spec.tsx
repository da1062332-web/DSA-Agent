// apps/web/src/features/lender-cases/LenderFeesCard.spec.tsx — owner: Devyani (P4-09).
// This repo's web specs render with renderToString, which runs no effects and dispatches no clicks, so the logic the
// card derives lives in fees-view.ts and is tested directly. The component itself gets a render check.
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LenderFeesCard } from './LenderFeesCard';
import type { LenderFee } from './fees-api';
import { feeNeedsDate, feeStatusColour, feeWhenLabel, formatFeeAmount, overdueFeeCount } from './fees-view';

const fee = (over: Partial<LenderFee> = {}): LenderFee => ({
  id: 'lfee_1',
  lenderCaseId: 'lcs_1',
  feeType: 'IMD',
  amount: { amount: '2500.00', currency: 'INR' },
  mode: null,
  receiptRef: null,
  paidOn: null,
  status: 'EXPECTED',
  notes: null,
  recordedOn: '2026-12-06',
  overdue: false,
  lockVersion: 0,
  ...over,
});

describe('P4-09 banking partner fees card', () => {
  it('TEST-WEB-LFEE-01 shows an amount as rupees with paise, and says so when it is not rupees', () => {
    expect(formatFeeAmount({ amount: '2500.00', currency: 'INR' })).toBe('₹2,500.00');
    // Paise are always shown: a fee is a number somebody will reconcile against a bank receipt.
    expect(formatFeeAmount({ amount: '2500.5', currency: 'INR' })).toBe('₹2,500.50');
    // Nothing is silently rendered as rupees.
    expect(formatFeeAmount({ amount: '100.00', currency: 'USD' })).toBe('100.00 USD');
    expect(formatFeeAmount(null)).toBe('');
    // An amount that is not a number is shown as it came, rather than as NaN.
    expect(formatFeeAmount({ amount: 'not-a-number', currency: 'INR' })).toBe('not-a-number INR');
  });

  it('TEST-WEB-LFEE-02 counts fees to chase from the server flag, never from the browser clock', () => {
    expect(overdueFeeCount([fee({ overdue: true }), fee({ id: 'lfee_2' })])).toBe(1);
    // A fee recorded long ago with overdue false stays uncounted: the API decides it on calendar days, and the
    // browser may be in another zone.
    expect(overdueFeeCount([fee({ recordedOn: '2020-01-01', overdue: false })])).toBe(0);
    expect(overdueFeeCount([])).toBe(0);
  });

  it('TEST-WEB-LFEE-03 overdue colours a row red whatever its status says', () => {
    expect(feeStatusColour('EXPECTED', true)).toBe('error');
    expect(feeStatusColour('EXPECTED', false)).toBe('warning');
    expect(feeStatusColour('PAID', false)).toBe('success');
    expect(feeStatusColour('REFUNDED', false)).toBe('info');
    expect(feeStatusColour('WAIVED', false)).toBe('default');
  });

  it('TEST-WEB-LFEE-04 a fee reads as overdue in words, not only in colour', () => {
    expect(feeWhenLabel(fee({ overdue: true }))).toBe('Unpaid since 2026-12-06');
    expect(feeWhenLabel(fee())).toBe('Recorded 2026-12-06');
    expect(feeWhenLabel(fee({ status: 'PAID', paidOn: '2026-12-08' }))).toBe('Paid 2026-12-08');
    expect(feeWhenLabel(fee({ status: 'WAIVED' }))).toBe('Not needed by the banking partner');
  });

  it('TEST-WEB-LFEE-05 the screen agrees with the API about which statuses need a date', () => {
    // Mirrors assertDatedStatus in fees-service and the CHECK on the column, so the Save button is disabled rather
    // than the user meeting a 422.
    expect(feeNeedsDate('PAID')).toBe(true);
    expect(feeNeedsDate('REFUNDED')).toBe(true);
    expect(feeNeedsDate('EXPECTED')).toBe(false);
    expect(feeNeedsDate('WAIVED')).toBe(false);
  });

  it('TEST-WEB-LFEE-06 renders its loading state before the fees have loaded', () => {
    const html = renderToString(<LenderFeesCard caseId="lcs_1" canEdit />);
    expect(html).toContain('lenderCaseFees.loading');
  });

  it('TEST-WEB-LFEE-07 offers no control at all without the write permission', () => {
    // Seeing what the bank is waiting for is part of working the case; only writing needs the grant.
    const readOnly = renderToString(<LenderFeesCard caseId="lcs_1" canEdit={false} />);
    expect(readOnly).not.toContain('lenderCaseFees.add');
    expect(readOnly).not.toContain('lenderCaseFees.new-amount');
  });
});
