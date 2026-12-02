// P4-16: the pure rules of the fraud and risk screens. Synthetic values only.
import type { FraudCheckResource } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  canManageNegativeList,
  canOverride,
  canReadFraud,
  canRunCheck,
  emptyDraft,
  entryLine,
  entryProblems,
  reasonProblem,
  riskBadge,
  vendorLine,
} from './fraud-view';

const check = (over: Partial<FraudCheckResource> = {}): FraudCheckResource => ({
  id: 'frc_1',
  applicationId: 'app_1',
  trigger: 'MANUAL',
  status: 'COMPLETE',
  band: 'LOW',
  internalBand: 'LOW',
  vendor: { status: 'NOT_CONFIGURED', provider: null, band: null, reference: null },
  hits: [],
  holdApplied: false,
  cleared: true,
  suppressedByCheckId: null,
  override: null,
  checkedAt: '2026-12-02T10:00:00.000Z',
  version: 0,
  ...over,
});
const can =
  (...codes: string[]) =>
  (code: string) =>
    codes.includes(code);

describe('P4-16 the Risk badge', () => {
  it('TEST-FRD-WEB-001 LOW is a green low risk with nothing found, MEDIUM a warning that nothing was held, HIGH a red high risk', () => {
    expect(riskBadge(check())).toMatchObject({
      label: 'Low risk',
      tone: 'success',
      explanation: 'Nothing was found against this application.',
    });
    expect(riskBadge(check({ band: 'MEDIUM' }))).toMatchObject({ label: 'Medium risk', tone: 'warning' });
    expect(riskBadge(check({ band: 'MEDIUM' })).explanation).toMatch(/nothing was held/);
    expect(riskBadge(check({ band: 'HIGH', cleared: false }))).toMatchObject({
      label: 'High risk',
      tone: 'error',
    });
  });

  it('TEST-FRD-WEB-002 a HIGH check that held the application says so and says what can be done; one that did not hold it says why', () => {
    const held = riskBadge(check({ band: 'HIGH', cleared: false, holdApplied: true }));
    expect(held.label).toBe('High risk, on hold');
    expect(held.explanation).toMatch(/put on hold/);
    expect(held.explanation).toMatch(/override/);
    expect(
      riskBadge(check({ band: 'HIGH', cleared: false, suppressedByCheckId: 'frc_0' })).explanation,
    ).toMatch(/overridden earlier/);
    expect(riskBadge(check({ band: 'HIGH', cleared: false })).explanation).toMatch(/already on hold/);
  });

  it('TEST-FRD-WEB-003 a check whose vendor did not answer is never drawn as a clean pass, whatever its band', () => {
    const medium = riskBadge(check({ status: 'VENDOR_ERROR', band: 'MEDIUM', cleared: false }));
    expect(medium.label).toBe('Medium risk, not complete');
    expect(medium.tone).toBe('warning');
    expect(medium.explanation).toMatch(/not complete and is not a pass/);
    const high = riskBadge(check({ status: 'VENDOR_ERROR', band: 'HIGH', cleared: false }));
    expect(high).toMatchObject({ label: 'High risk, not complete', tone: 'error' });
    expect(riskBadge(check({ status: 'VENDOR_ERROR', band: 'MEDIUM', cleared: false })).label).not.toBe(
      'Low risk',
    );
  });

  it('TEST-FRD-WEB-004 an overridden check says it was overridden, with the reason', () => {
    const overridden = riskBadge(
      check({
        band: 'HIGH',
        cleared: true,
        override: {
          reason: 'relative, verified',
          overriddenBy: 'usr_1',
          overriddenAt: '2026-12-02T11:00:00.000Z',
        },
      }),
    );
    expect(overridden).toMatchObject({ label: 'High risk, overridden', tone: 'warning' });
    expect(overridden.explanation).toBe('Overridden with a reason: relative, verified');
  });

  it('TEST-FRD-WEB-005 the vendor is described in one line for each of its four states', () => {
    expect(vendorLine({ status: 'NOT_CONFIGURED', provider: null, band: null, reference: null })).toMatch(
      /internal rules only/,
    );
    expect(vendorLine({ status: 'NO_CONSENT', provider: null, band: null, reference: null })).toMatch(
      /has not given consent/,
    );
    expect(vendorLine({ status: 'OK', provider: 'FRAUD_REST', band: 'MEDIUM', reference: null })).toBe(
      'Fraud vendor (FRAUD_REST): medium risk.',
    );
    expect(vendorLine({ status: 'ERROR', provider: 'FRAUD_REST', band: null, reference: null })).toBe(
      'The fraud vendor did not answer.',
    );
  });
});

describe('P4-16 who may do what', () => {
  it('TEST-FRD-WEB-006 fraud.read reads and runs; fraud.override overrides a HIGH check nobody has overridden and keeps the negative list', () => {
    expect(canReadFraud(can('fraud.read'))).toBe(true);
    expect(canReadFraud(can('application.read'))).toBe(false);
    expect(canRunCheck(can('fraud.read'))).toBe(true);
    expect(canManageNegativeList(can('fraud.read'))).toBe(false);
    expect(canManageNegativeList(can('fraud.override'))).toBe(true);
    const high = check({ band: 'HIGH', cleared: false });
    expect(canOverride(high, can('fraud.read', 'fraud.override'))).toBe(true);
    expect(canOverride(high, can('fraud.read'))).toBe(false);
    expect(canOverride(null, can('fraud.override'))).toBe(false);
    expect(canOverride(check({ band: 'MEDIUM' }), can('fraud.override'))).toBe(false);
    expect(
      canOverride(
        check({
          band: 'HIGH',
          override: { reason: 'x'.repeat(6), overriddenBy: 'u', overriddenAt: '2026-12-02T11:00:00.000Z' },
        }),
        can('fraud.override'),
      ),
    ).toBe(false);
  });
});

describe('P4-16 what a person types', () => {
  it('TEST-FRD-WEB-007 a reason is 5 to 500 characters of plain words: no PAN, account number or date of birth', () => {
    expect(reasonProblem('relative, verified')).toBeNull();
    expect(reasonProblem('  ok ')).toMatch(/at least 5/);
    expect(reasonProblem('')).toMatch(/at least 5/);
    expect(reasonProblem('x'.repeat(501))).toMatch(/at most 500/);
    expect(reasonProblem('PAN is ABCDE1234F, checked')).toMatch(/plain words/);
    expect(reasonProblem('account 123456789012 is theirs')).toMatch(/plain words/);
    expect(reasonProblem('abc', 3)).toBeNull();
  });

  it('TEST-FRD-WEB-008 an entry is checked as the API checks it, field by field, and says what is wrong in words', () => {
    const draft = (
      kind: 'MOBILE' | 'EMAIL' | 'PAN' | 'EMPLOYER',
      value: string,
      reason = 'Known defaulter',
    ) => ({ kind, value, reason });
    expect(entryProblems(draft('MOBILE', '98765 43210'))).toEqual({});
    expect(entryProblems(draft('EMAIL', 'someone@example.test'))).toEqual({});
    expect(entryProblems(draft('PAN', 'abcde1234f'))).toEqual({});
    expect(entryProblems(draft('EMPLOYER', 'Acme Traders Private Limited'))).toEqual({});
    expect(entryProblems(draft('MOBILE', 'abc')).value).toMatch(/digits/);
    expect(entryProblems(draft('EMAIL', 'nope')).value).toMatch(/e-mail/);
    expect(entryProblems(draft('PAN', 'ABCDE12345')).value).toMatch(/five letters/);
    expect(entryProblems(draft('EMPLOYER', 'Acme 123456789012')).value).toMatch(/identity or account/);
    expect(entryProblems(draft('MOBILE', '')).value).toBe('Enter a value.');
    expect(entryProblems(draft('MOBILE', '9876543210', 'no')).reason).toMatch(/at least 3/);
    expect(entryProblems(draft('MOBILE', '9876543210', 'PAN ABCDE1234F misused')).reason).toMatch(
      /plain words/,
    );
    expect(emptyDraft()).toEqual({ kind: 'MOBILE', value: '', reason: '' });
  });

  it('TEST-FRD-WEB-009 an entry is named by its kind and its masked hint, never by a value', () => {
    expect(entryLine({ kind: 'MOBILE', displayHint: '+91 ****** 3210' })).toBe(
      'Mobile number: +91 ****** 3210',
    );
    expect(entryLine({ kind: 'PAN', displayHint: 'ABCDE****F' })).toBe('PAN: ABCDE****F');
    expect(entryLine({ kind: 'EMPLOYER', displayHint: 'Acme Traders' })).toBe('Employer: Acme Traders');
  });
});
