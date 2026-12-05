import { describe, expect, it } from 'vitest';
import { quarterLabel, recentQuarters } from '../payouts/PayoutTaxPanels';
import { formError, taxSummary, toForm, toPayload } from './tax-profile-model';

const profile = {
  connectorId: 'con_1',
  gstRegistered: false,
  panOperative: true,
  ldcRateBps: null,
  ldcValidFrom: null,
  ldcValidTo: null,
  lockVersion: 0,
  updatedAt: null,
};

describe('F-01 tax profile form', () => {
  it('TEST-F01-WEB-01 a certificate needs a rate and both dates in order', () => {
    const f = { ...toForm(profile), hasCertificate: true };
    expect(formError(f)).toMatch(/percent/);
    expect(formError({ ...f, ldcRatePercent: '0.5' })).toMatch(/both/);
    expect(
      formError({ ...f, ldcRatePercent: '0.5', ldcValidFrom: '2026-12-31', ldcValidTo: '2026-10-01' }),
    ).toMatch(/before/);
    const ok = { ...f, ldcRatePercent: '0.5', ldcValidFrom: '2026-10-01', ldcValidTo: '2026-12-31' };
    expect(formError(ok)).toBeNull();
    expect(toPayload(ok)).toEqual({
      gstRegistered: false,
      panOperative: true,
      ldcRateBps: 50,
      ldcValidFrom: '2026-10-01',
      ldcValidTo: '2026-12-31',
    });
  });

  it('TEST-F01-WEB-02 without a certificate the dates are cleared', () => {
    const f = {
      ...toForm({ ...profile, ldcRateBps: 50, ldcValidFrom: '2026-10-01', ldcValidTo: '2026-12-31' }),
      hasCertificate: false,
    };
    expect(toPayload(f)).toMatchObject({ ldcRateBps: null, ldcValidFrom: null, ldcValidTo: null });
    expect(taxSummary({ ...profile, panOperative: false })).toContain('no-PAN rate');
  });

  it('TEST-F01-WEB-03 register quarters follow the Indian financial year', () => {
    expect(recentQuarters(new Date('2026-12-05T06:00:00Z'), 4)).toEqual([
      '2026-Q3',
      '2026-Q2',
      '2026-Q1',
      '2025-Q4',
    ]);
    expect(quarterLabel('2026-Q4')).toBe('FY 2026-27 Q4 (January to March 2027)');
  });
});
