// P4-04 product variant contract (owner: Dipanshu): each variant brings exactly its own detail, a balance transfer never carries a
// loan account number, and an insurance type maps to its commission category.
import { describe, expect, it } from 'vitest';
import {
  BalanceTransferInputSchema,
  InsuranceLineInputSchema,
  insuranceCommissionCategory,
  variantIssues,
} from './product-variant';

const bt = {
  existingLenderName: 'Synthetic Finance Ltd',
  outstandingPrincipal: { amount: '400000.00', currency: 'INR' },
  currentEmi: { amount: '12500.00', currency: 'INR' },
  monthsPaid: 18,
};

describe('P4-04 product variant contract', () => {
  it('TEST-VAR-C-001 each variant needs its own detail and refuses the other one', () => {
    expect(variantIssues('FRESH', {})).toEqual([]);
    expect(variantIssues('BALANCE_TRANSFER', { balanceTransfer: bt })).toEqual([]);
    expect(variantIssues('TOP_UP', { topUpOfApplicationId: 'app_1' })).toEqual([]);
    expect(variantIssues('BALANCE_TRANSFER', {})).toEqual([{ field: 'balanceTransfer', issue: 'REQUIRED' }]);
    expect(variantIssues('TOP_UP', {})).toEqual([{ field: 'topUpOfApplicationId', issue: 'REQUIRED' }]);
    expect(
      variantIssues('FRESH', { balanceTransfer: bt, topUpOfApplicationId: 'app_1' }).map((i) => i.issue),
    ).toEqual(['NOT_ALLOWED', 'NOT_ALLOWED']);
  });

  it('TEST-VAR-C-002 a balance transfer refuses a loan account number, as a field or typed into the lender name', () => {
    expect(BalanceTransferInputSchema.safeParse(bt).success).toBe(true);
    for (const key of ['loanAccountNumber', 'accountNumber', 'lan']) {
      expect(BalanceTransferInputSchema.safeParse({ ...bt, [key]: '123456789012' }).success, key).toBe(false);
    }
    expect(
      BalanceTransferInputSchema.safeParse({ ...bt, existingLenderName: 'Bank 004512345678' }).success,
    ).toBe(false);
    expect(
      BalanceTransferInputSchema.safeParse({ ...bt, currentEmi: { amount: '0', currency: 'INR' } }).success,
    ).toBe(false);
    expect(BalanceTransferInputSchema.safeParse({ ...bt, monthsPaid: -1 }).success).toBe(false);
  });

  it('TEST-VAR-C-003 an insurance line maps its type to the commission category and checks premium and provider', () => {
    expect(insuranceCommissionCategory('CREDIT_LIFE')).toBe('INS_CREDIT_LIFE');
    expect(insuranceCommissionCategory('PROPERTY')).toBe('INS_PROPERTY');
    const line = {
      insuranceType: 'CREDIT_LIFE',
      premium: { amount: '8500.00', currency: 'INR' },
      provider: 'Synthetic Life',
    };
    expect(InsuranceLineInputSchema.safeParse(line).success).toBe(true);
    expect(InsuranceLineInputSchema.safeParse({ ...line, insuranceType: 'MOTOR' }).success).toBe(false);
    expect(
      InsuranceLineInputSchema.safeParse({ ...line, premium: { amount: '8500', currency: 'USD' } }).success,
    ).toBe(false);
    expect(InsuranceLineInputSchema.safeParse({ ...line, policyNumber: 'X1' }).success).toBe(false);
  });
});
