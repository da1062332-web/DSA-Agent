// F-03 lender agreement expiry (guest work by Dipanshu in Devyani's lender cases): a case goes to a lender only while the agreement's dates
// cover today, whatever its status says. No database.
import { describe, expect, it } from 'vitest';
import { assertAgreementInForce } from './service';

describe('F-03 lender-case check: the agreement must cover today', () => {
  const emp = { dsa_code: 'DSA-HDFC-01', valid_from: '2026-02-01', valid_to: '2027-01-31' };

  it('TEST-EMPEXP-008 a case is refused the day after the end date, even while the status still says ACTIVE', () => {
    // 1 Feb 00:10 in India is still 31 Jan in UTC: the refusal follows the India date.
    const firstFeb = new Date('2027-01-31T18:40:00Z');
    expect(() => assertAgreementInForce(emp, firstFeb)).toThrowError(/ended on 2027-01-31/);
    try {
      assertAgreementInForce(emp, firstFeb);
    } catch (e) {
      expect(e).toMatchObject({
        code: 'EMPANELMENT_INACTIVE',
        details: [{ field: 'empanelmentId', issue: 'AGREEMENT_ENDED' }],
      });
    }
  });

  it('TEST-EMPEXP-009 the last day is still valid, an open end is always valid, and a future start is refused', () => {
    expect(() => assertAgreementInForce(emp, new Date('2027-01-31T12:00:00Z'))).not.toThrow();
    expect(() =>
      assertAgreementInForce({ ...emp, valid_to: null }, new Date('2099-01-01T00:00:00Z')),
    ).not.toThrow();
    expect(() => assertAgreementInForce(emp, new Date('2026-01-15T00:00:00Z'))).toThrowError(
      /starts on 2026-02-01/,
    );
  });

  it('TEST-EMPEXP-010 a row without dates (an in-memory fixture) is not refused on dates', () => {
    expect(() => assertAgreementInForce({ dsa_code: 'X' }, new Date())).not.toThrow();
  });
});
