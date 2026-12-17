import { describe, expect, it } from 'vitest';
import { computeApplicationReadiness, type ReadinessInput } from './readiness';

function baseInput(overrides: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    applicationId: 'app_1',
    customerId: 'cus_1',
    status: 'DRAFT',
    productCategory: 'PL',
    productVersionId: null,
    requestedAmount: '500000.00',
    tenureMonths: 36,
    purposeCode: 'PERSONAL',
    applicantType: 'SALARIED',
    primaryCustomerId: 'cus_1',
    primaryPartyType: 'INDIVIDUAL',
    primaryFinancials: {
      customerId: 'cus_1',
      partyType: 'INDIVIDUAL',
      monthlyIncome: { amount: '80000.00', currency: 'INR' },
      monthlyObligations: { amount: '10000.00', currency: 'INR' },
      employmentType: 'SALARIED',
      constitution: null,
      vintageMonths: 24,
      birthYear: 1992,
      pincode: '411001',
      hasBankAccount: true,
      hasWorkplaceName: true,
    },
    coApplicants: [],
    collateralCount: 0,
    checklistItems: [],
    eligibleLenders: 0,
    feeDisclosureCount: 0,
    lenderCaseStatuses: [],
    hasFinancialsPort: true,
    ...overrides,
  };
}

describe('computeApplicationReadiness', () => {
  it('flags missing product, customer profile, bank account, and HL collateral on draft stage', () => {
    const res = computeApplicationReadiness(
      baseInput({
        productCategory: 'HL',
        primaryFinancials: {
          customerId: 'cus_1',
          partyType: 'INDIVIDUAL',
          monthlyIncome: null,
          monthlyObligations: null,
          employmentType: null,
          constitution: null,
          vintageMonths: null,
          birthYear: null,
          pincode: null,
          hasBankAccount: false,
          hasWorkplaceName: false,
        },
      }),
    );

    const draft = res.stages.find((s) => s.key === 'draft')!;
    expect(draft.readyToAdvance).toBe(false);
    expect(draft.blockers.map((b) => b.code)).toEqual([
      'PRIMARY_PROFILE',
      'PRODUCT_SELECTED',
      'COLLATERAL',
    ]);
    expect(draft.blockers[0]?.fixPath).toBe('/customers/cus_1');
    expect(res.summary.primaryProfileMissing).toContain('Bank account details');
  });

  it('marks draft and documents ready once product, checklist, and mandatory documents are accepted', () => {
    const res = computeApplicationReadiness(
      baseInput({
        status: 'UNDER_REVIEW',
        productVersionId: 'prv_1',
        checklistItems: [
          { mandatory: true, status: 'ACCEPTED' },
          { mandatory: false, status: 'PENDING' },
        ],
        eligibleLenders: 2,
      }),
    );

    expect(res.activeStage).toBe('review');
    expect(res.stages.find((s) => s.key === 'draft')?.readyToAdvance).toBe(true);
    expect(res.stages.find((s) => s.key === 'documents')?.readyToAdvance).toBe(true);
    expect(res.stages.find((s) => s.key === 'review')?.readyToAdvance).toBe(true);
    expect(res.stages.find((s) => s.key === 'ready')?.readyToAdvance).toBe(false);
  });
});
