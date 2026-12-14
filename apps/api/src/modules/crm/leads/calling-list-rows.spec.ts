// TEST-CALL-ROWS: what an uploaded calling-list CSV turns into. Synthetic data only.
import { CALLING_LIST_MAX_ROWS } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { prepareCallingRows, shareOut } from './calling-list-rows';

const csv = (...lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');
const issueOf = (file: Buffer) => {
  try {
    prepareCallingRows(file);
  } catch (err) {
    return (err as { details: { issue: string }[] }).details[0]?.issue;
  }
  return 'accepted';
};

describe('TEST-CALL-ROWS calling-list CSV', () => {
  it('TEST-CALL-ROWS-01 accepts the usual header spellings and ways of writing a mobile', () => {
    const out = prepareCallingRows(
      csv(
        'Customer Name,Mobile No.,City',
        'Asha Synthetic,98765 00001,Pune',
        'Bharat Synthetic,+91-98765-00002,Pune',
        'Chitra Synthetic,09876500003,Pune',
      ),
    );
    expect(out.rows.map((r) => r.mobileE164)).toEqual(['+919876500001', '+919876500002', '+919876500003']);
    expect(out.skipped).toEqual([]);
    expect(out.totalRows).toBe(3);
  });

  it('TEST-CALL-ROWS-02 leaves out a bad name, a bad number and a repeat, saying which row', () => {
    const out = prepareCallingRows(
      csv(
        'name,phone',
        'A,9876500001',
        'PAN ABCDE1234F,9876500002',
        'Lost Digits,9.19877E+11',
        'Asha Synthetic,9876500003',
        'Asha Again,+919876500003',
      ),
    );
    expect(out.rows).toEqual([{ rowNumber: 4, fullName: 'Asha Synthetic', mobileE164: '+919876500003' }]);
    expect(out.skipped).toEqual([
      { rowNumber: 1, reason: 'INVALID_NAME' },
      { rowNumber: 2, reason: 'INVALID_NAME' },
      { rowNumber: 3, reason: 'INVALID_MOBILE' },
      { rowNumber: 5, reason: 'DUPLICATE_IN_FILE' },
    ]);
  });

  it('TEST-CALL-ROWS-03 refuses a file without both columns, without rows, or with too many', () => {
    expect(issueOf(csv('name,city', 'Asha Synthetic,Pune'))).toBe('MISSING_COLUMNS');
    expect(issueOf(csv('name,mobile'))).toBe('FILE_EMPTY');
    const many = Array.from({ length: CALLING_LIST_MAX_ROWS + 1 }, (_, i) => `Person ${i},98765${10000 + i}`);
    expect(issueOf(csv('name,mobile', ...many))).toBe('MAX_ROWS_EXCEEDED');
  });

  it('TEST-CALL-ROWS-04 shares entries in turn, so counts differ by one at most', () => {
    expect([...shareOut(['1', '2', '3', '4', '5'], ['a', 'b'])]).toEqual([
      ['a', ['1', '3', '5']],
      ['b', ['2', '4']],
    ]);
  });
});
