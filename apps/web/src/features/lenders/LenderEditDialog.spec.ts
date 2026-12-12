import { describe, expect, it } from 'vitest';
import { lenderProfileChanges } from './LenderEditDialog';

const lender = { name: 'Test Bank', lenderType: 'BANK' as const, regulatorRef: 'RBI/01' };

describe('Lender Directory edit', () => {
  it('TEST-LND-EDIT-001 sends only the fields that changed', () => {
    expect(lenderProfileChanges(lender, { ...lender, name: ' Test Bank Ltd ' })).toEqual({
      name: 'Test Bank Ltd',
    });
    expect(lenderProfileChanges(lender, { ...lender, lenderType: 'NBFC' })).toEqual({ lenderType: 'NBFC' });
  });

  it('TEST-LND-EDIT-002 an untouched form has nothing to save, with or without a regulator reference', () => {
    expect(lenderProfileChanges(lender, { ...lender })).toEqual({});
    expect(lenderProfileChanges({ ...lender, regulatorRef: null }, { ...lender, regulatorRef: '' })).toEqual(
      {},
    );
  });

  it('TEST-LND-EDIT-003 an emptied regulator reference is cleared with null', () => {
    expect(lenderProfileChanges(lender, { ...lender, regulatorRef: '  ' })).toEqual({ regulatorRef: null });
  });
});
