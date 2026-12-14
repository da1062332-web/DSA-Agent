// TEST-APP-AUTO automatic credit review checks (2026-11-28). Synthetic values only.
import { describe, expect, it } from 'vitest';
import { allPass, plannedChecks, runAllChecks, type AutoReviewFacts } from './auto-review-rules';

const facts = (over: Partial<AutoReviewFacts> = {}): AutoReviewFacts => ({
  status: 'UNDER_REVIEW',
  onHold: false,
  productCategory: 'PL',
  requestedAmount: '500000.00',
  tenureMonths: 46,
  mandatoryItems: [{ status: 'ACCEPTED' }, { status: 'WAIVED' }],
  borrowerIncome: true,
  hasBankAccount: true,
  liveCollateral: 0,
  latestMatch: { eligibleCount: 3, requestedAmount: '500000.00', tenureMonths: 46 },
  ...over,
});
const failed = (f: AutoReviewFacts) =>
  runAllChecks(f)
    .filter((c) => c.result === 'FAIL')
    .map((c) => c.code);

describe('TEST-APP-AUTO automatic credit review checks', () => {
  it('TEST-APP-AUTO-01 a complete file at Credit review passes every check', () => {
    const checks = runAllChecks(facts());
    expect(checks.map((c) => c.code)).toEqual([
      'AT_CREDIT_REVIEW',
      'NOT_ON_HOLD',
      'DOCUMENTS_COMPLETE',
      'BORROWER_INCOME',
      'BORROWER_BANK_ACCOUNT',
      'ELIGIBLE_LENDER',
    ]);
    expect(allPass(checks)).toBe(true);
  });

  it('TEST-APP-AUTO-02 each gap fails its own check, with what to do', () => {
    expect(failed(facts({ status: 'DOCUMENTS_PENDING' }))).toEqual(['AT_CREDIT_REVIEW']);
    expect(failed(facts({ onHold: true }))).toEqual(['NOT_ON_HOLD']);
    expect(failed(facts({ mandatoryItems: [{ status: 'ACCEPTED' }, { status: 'PENDING' }] }))).toEqual([
      'DOCUMENTS_COMPLETE',
    ]);
    expect(failed(facts({ mandatoryItems: [] }))).toEqual(['DOCUMENTS_COMPLETE']);
    expect(failed(facts({ borrowerIncome: false }))).toEqual(['BORROWER_INCOME']);
    expect(failed(facts({ hasBankAccount: false }))).toEqual(['BORROWER_BANK_ACCOUNT']);
    expect(failed(facts({ latestMatch: null }))).toEqual(['ELIGIBLE_LENDER']);
    expect(
      failed(facts({ latestMatch: { eligibleCount: 0, requestedAmount: '500000.00', tenureMonths: 46 } })),
    ).toEqual(['ELIGIBLE_LENDER']);
    expect(allPass(runAllChecks(facts({ onHold: true })))).toBe(false);
  });

  it('TEST-APP-AUTO-03 a lender match run on an older amount or tenure does not count', () => {
    const stale = runAllChecks(
      facts({ latestMatch: { eligibleCount: 3, requestedAmount: '400000.00', tenureMonths: 46 } }),
    ).find((c) => c.code === 'ELIGIBLE_LENDER')!;
    expect(stale).toMatchObject({
      result: 'FAIL',
      detail: expect.stringMatching(/changed after the last lender match/),
    });
    expect(
      failed(facts({ latestMatch: { eligibleCount: 3, requestedAmount: '500000', tenureMonths: 46 } })),
    ).toEqual([]);
  });

  it('TEST-APP-AUTO-04 a secured loan also needs the property on the file', () => {
    expect(plannedChecks('HL').map((c) => c.code)).toContain('PROPERTY_PLEDGED');
    expect(plannedChecks('PL').map((c) => c.code)).not.toContain('PROPERTY_PLEDGED');
    expect(failed(facts({ productCategory: 'LAP' }))).toEqual(['PROPERTY_PLEDGED']);
    expect(failed(facts({ productCategory: 'LAP', liveCollateral: 1 }))).toEqual([]);
  });
});
