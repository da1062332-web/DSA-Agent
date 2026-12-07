// apps/api/test/mapped-statement-parser.spec.ts — owner: Devyani — P2-02 mapping-driven statement parsing.
// The rules worth pinning here are the ones that decide whether a number is believed: a reversal read as a payment,
// a day-first date read month-first, and a column that quietly is not there.
import { describe, expect, it } from 'vitest';
import {
  parseAmount,
  parseMappedCsvFeed,
  parseStatementDate,
  splitCsvRow,
  type StatementMappingForParse,
} from '../src/modules/reconciliation/mapped-statement-parser';

const mapping = (over: Partial<StatementMappingForParse> = {}): StatementMappingForParse => ({
  columnMap: {
    'Loan A/c': 'loanAccount',
    Borrower: 'customerName',
    'Disbursed Amt': 'disbursedAmount',
    Payout: 'commissionAmount',
    TDS: 'taxDeducted',
    'Paid On': 'paidOn',
  },
  dateFormat: 'DD-MM-YYYY',
  negativeNotation: 'MINUS',
  hasHeaderRow: true,
  ...over,
});

const FILE = [
  'Loan A/c,Borrower,Disbursed Amt,Payout,TDS,Paid On',
  'LN-001,Ravi Kumar,"10,00,000.00","12,500.00",250.00,30-11-2026',
  'LN-002,Asha Shah,500000.00,6250.00,125.00,30-11-2026',
].join('\n');

describe('P2-02 mapping-driven statement parsing', () => {
  it('TEST-REC-201 reads every line against the lender stated columns', () => {
    const result = parseMappedCsvFeed(FILE, mapping());

    expect(result.format).toBe('CSV');
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({
      loanAccount: 'LN-001',
      customerName: 'Ravi Kumar',
      disbursedAmount: 1000000,
      commissionAmount: 12500,
      taxDeducted: 250,
      paidOn: '2026-11-30',
    });
    expect(result.totalCommission).toBe(18750);
    expect(result.netCommission).toBe(18750 - 375);
  });

  it('TEST-REC-202 matches a header whatever its case or spacing, because a bank file is not consistent', () => {
    const shouted = FILE.replace(
      'Loan A/c,Borrower,Disbursed Amt,Payout,TDS,Paid On',
      '  LOAN A/C , borrower ,Disbursed   Amt,PAYOUT,tds,Paid On',
    );
    expect(parseMappedCsvFeed(shouted, mapping()).lines[0]!.loanAccount).toBe('LN-001');
  });

  it('TEST-REC-203 refuses a file that does not hold a column the mapping names', () => {
    const renamed = FILE.replace('Payout', 'Commission Payable');
    // Silently producing zero commission is the failure this replaces; the import stops and names the column.
    expect(() => parseMappedCsvFeed(renamed, mapping())).toThrowError(/commissionAmount/);
  });

  it('TEST-REC-204 reads a reversal written the way the lender says it writes one', () => {
    expect(parseAmount('(1,234.00)', 'BRACKETS', 'commissionAmount', 2)).toBe(-1234);
    expect(parseAmount('-1,234.00', 'MINUS', 'commissionAmount', 2)).toBe(-1234);
  });

  it('TEST-REC-205 refuses a bracketed amount from a lender set to write a minus', () => {
    // Reading (1,234.00) as +1234 turns money taken back into money received. A failed import beats a wrong number.
    expect(() => parseAmount('(1,234.00)', 'MINUS', 'commissionAmount', 7)).toThrowError(/brackets/i);
  });

  it('TEST-REC-206 treats grouping commas, spaces and the rupee sign as presentation, and a letter as an error', () => {
    expect(parseAmount('₹ 1,00,000.50', 'MINUS', 'disbursedAmount', 2)).toBe(100000.5);
    expect(parseAmount('', 'MINUS', 'taxDeducted', 2)).toBe(0);
    expect(() => parseAmount('12,50O.00', 'MINUS', 'commissionAmount', 3)).toThrowError(/not a number/i);
  });

  it('TEST-REC-207 reads a date only in the format the lender stated', () => {
    expect(parseStatementDate('03-12-2026', 'DD-MM-YYYY', 1)).toBe('2026-12-03');
    expect(parseStatementDate('03/12/2026', 'DD/MM/YYYY', 1)).toBe('2026-12-03');
    expect(parseStatementDate('2026-12-03', 'YYYY-MM-DD', 1)).toBe('2026-12-03');
    expect(parseStatementDate('3-Dec-2026', 'DD-MMM-YYYY', 1)).toBe('2026-12-03');
  });

  it('TEST-REC-208 never guesses between a day-first and a month-first reading', () => {
    // 03-12-2026 is the 3rd of December day-first and the 12th of March month-first. Both parse; one is wrong.
    // Stating the format is what makes the answer knowable, so the other format is simply refused.
    expect(parseStatementDate('03-12-2026', 'DD-MM-YYYY', 1)).toBe('2026-12-03');
    expect(() => parseStatementDate('03-12-2026', 'YYYY-MM-DD', 1)).toThrowError(/not a .* date/i);
  });

  it('TEST-REC-209 refuses a date that matches the format but is not a day', () => {
    expect(() => parseStatementDate('31-02-2026', 'DD-MM-YYYY', 4)).toThrowError(/not a .* date/i);
  });

  it('TEST-REC-210 refuses a line with no loan account, which could never be matched', () => {
    const blank = FILE.replace('LN-002', '');
    expect(() => parseMappedCsvFeed(blank, mapping())).toThrowError(/loanAccount/);
  });

  it('TEST-REC-211 reads a file with no header row by column number', () => {
    const headless = ['LN-001,Ravi Kumar,1000000.00,12500.00,250.00,30-11-2026'].join('\n');
    const byNumber = mapping({
      hasHeaderRow: false,
      columnMap: {
        '1': 'loanAccount',
        '2': 'customerName',
        '3': 'disbursedAmount',
        '4': 'commissionAmount',
        '5': 'taxDeducted',
        '6': 'paidOn',
      },
    });
    expect(parseMappedCsvFeed(headless, byNumber).lines[0]!.commissionAmount).toBe(12500);
  });

  it('TEST-REC-212 refuses a headerless mapping keyed by a name rather than a column number', () => {
    const headless = ['LN-001,Ravi,1000000.00,12500.00,250.00,30-11-2026'].join('\n');
    expect(() => parseMappedCsvFeed(headless, mapping({ hasHeaderRow: false }))).toThrowError(
      /column number/i,
    );
  });

  it('TEST-REC-213 keeps a quoted field that holds a comma whole', () => {
    expect(splitCsvRow('LN-001,"Kumar, Ravi",100')).toEqual(['LN-001', 'Kumar, Ravi', '100']);
    expect(splitCsvRow('a,"say ""hi""",c')).toEqual(['a', 'say "hi"', 'c']);
  });

  it('TEST-REC-214 tax is optional, because not every lender deducts it on the statement', () => {
    const noTax = mapping({
      columnMap: {
        'Loan A/c': 'loanAccount',
        Borrower: 'customerName',
        'Disbursed Amt': 'disbursedAmount',
        Payout: 'commissionAmount',
        'Paid On': 'paidOn',
      },
    });
    const file = [
      'Loan A/c,Borrower,Disbursed Amt,Payout,Paid On',
      'LN-001,Ravi,1000000.00,12500.00,30-11-2026',
    ].join('\n');
    const result = parseMappedCsvFeed(file, noTax);
    expect(result.lines[0]!.taxDeducted).toBe(0);
    expect(result.netCommission).toBe(12500);
  });
});
