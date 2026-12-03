// P2-02 statement mapping form rules (owner: Devyani). The two rules that decide whether a lender's file can be read
// at all, checked without rendering: every required field named, and no column asked to be two things at once.
import { describe, expect, it } from 'vitest';
import { emptyFieldMap, mapError, toColumnMap, toFieldMap } from './statement-mapping';

const complete = () => ({
  ...emptyFieldMap(),
  loanAccount: 'Loan A/c',
  customerName: 'Borrower',
  disbursedAmount: 'Disbursed Amt',
  commissionAmount: 'Payout',
  paidOn: 'Paid On',
});

describe('P2-02 statement mapping form', () => {
  it('TEST-WEB-REC-01 a complete map saves, and round-trips through the stored direction', () => {
    const fields = complete();
    expect(mapError(fields)).toBeNull();

    const stored = toColumnMap(fields);
    expect(stored).toEqual({
      'Loan A/c': 'loanAccount',
      Borrower: 'customerName',
      'Disbursed Amt': 'disbursedAmount',
      Payout: 'commissionAmount',
      'Paid On': 'paidOn',
    });
    expect(toFieldMap(stored)).toEqual(fields);
  });

  it('TEST-WEB-REC-02 a missing required field is named in the words on the form, not as a field name', () => {
    const err = mapError({ ...complete(), commissionAmount: '  ' });
    expect(err).toContain('Commission paid');
    expect(err).not.toContain('commissionAmount');
  });

  it('TEST-WEB-REC-03 two fields given the same column is refused, however it is capitalised', () => {
    // The parser compares headers without case or repeated space, so these are one column to it. Allowing the
    // save would have it read the same money as two different fields.
    const err = mapError({ ...complete(), taxDeducted: 'payout' });
    expect(err).toContain('Commission paid');
    expect(err).toContain('Tax deducted (TDS)');

    expect(mapError({ ...complete(), taxDeducted: 'Paid  On' })).toContain('Payment date');
  });

  it('TEST-WEB-REC-04 an optional field left empty is left out of the saved map, not stored empty', () => {
    const stored = toColumnMap({ ...complete(), taxDeducted: '', rawRowRef: '  ' });
    expect(Object.values(stored)).not.toContain('taxDeducted');
    expect(Object.values(stored)).not.toContain('rawRowRef');
  });

  it('TEST-WEB-REC-05 an optional field that is filled in is kept, with its spacing trimmed', () => {
    const stored = toColumnMap({ ...complete(), taxDeducted: '  TDS Amt  ' });
    expect(stored['TDS Amt']).toBe('taxDeducted');
  });

  it('TEST-WEB-REC-06 a stored map missing an optional column gives that field an empty box', () => {
    const fields = toFieldMap({ 'Loan A/c': 'loanAccount' });
    expect(fields.loanAccount).toBe('Loan A/c');
    expect(fields.taxDeducted).toBe('');
  });
});
