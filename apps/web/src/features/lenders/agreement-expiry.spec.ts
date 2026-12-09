// F-03 lender agreement expiry: the badge and the block reason the screens show.
import { describe, expect, it } from 'vitest';
import { agreementBlockReason, dayAfter, daysLeft, expiryBadge, indiaToday } from './agreement-expiry';

describe('F-03 agreement expiry on screen', () => {
  it('TEST-EMPEXP-UI-01 today is the India date', () => {
    expect(indiaToday(new Date('2027-01-31T18:30:00Z'))).toBe('2027-02-01');
    expect(daysLeft('2027-01-31', '2027-01-24')).toBe(7);
  });

  it('TEST-EMPEXP-UI-02 the badge says how many days are left within 60 days, and nothing further off or with no end', () => {
    expect(expiryBadge({ validTo: '2027-01-31', status: 'ACTIVE' }, '2026-11-01')).toBeNull();
    expect(expiryBadge({ validTo: '2027-01-31', status: 'ACTIVE' }, '2026-12-02')).toEqual({
      label: 'Expires in 60 days',
      color: 'info',
    });
    expect(expiryBadge({ validTo: '2027-01-31', status: 'ACTIVE' }, '2027-01-01')?.color).toBe('warning');
    expect(expiryBadge({ validTo: '2027-01-31', status: 'ACTIVE' }, '2027-01-30')).toEqual({
      label: 'Expires in 1 day',
      color: 'error',
    });
    expect(expiryBadge({ validTo: '2027-01-31', status: 'ACTIVE' }, '2027-01-31')?.label).toBe(
      'Expires today',
    );
    expect(expiryBadge({ validTo: '2027-01-31', status: 'ACTIVE' }, '2027-02-01')?.label).toMatch(/Ended/);
    expect(expiryBadge({ validTo: null, status: 'ACTIVE' }, '2027-02-01')).toBeNull();
    expect(expiryBadge({ validTo: '2027-01-31', status: 'EXPIRED' }, '2027-02-01')).toBeNull();
  });

  it('TEST-EMPEXP-UI-06 an agreement the nightly job expired says it lapsed and can be renewed from tomorrow; a terminated one says nothing', () => {
    expect(expiryBadge({ validTo: '2027-01-31', status: 'EXPIRED', lapsed: true }, '2027-02-03')).toEqual({
      label: 'Lapsed: renew to send cases',
      color: 'error',
    });
    expect(expiryBadge({ validTo: '2027-01-31', status: 'EXPIRED', lapsed: false }, '2027-02-03')).toBeNull();
    expect(dayAfter('2027-02-28')).toBe('2027-03-01');
  });

  it('TEST-EMPEXP-UI-03 a lender case cannot use an agreement that ended, has not started or is not active, and the reason says why', () => {
    const a = { validFrom: '2026-02-01', validTo: '2027-01-31', status: 'ACTIVE' };
    expect(agreementBlockReason(a, '2027-01-31')).toBeNull();
    expect(agreementBlockReason(a, '2027-02-01')).toBe(
      'Agreement ended on 2027-01-31: ask for it to be renewed',
    );
    expect(agreementBlockReason(a, '2026-01-31')).toBe('Agreement starts on 2026-02-01');
    expect(agreementBlockReason({ ...a, status: 'SUSPENDED' }, '2026-06-01')).toBe('Agreement is suspended');
  });
});
