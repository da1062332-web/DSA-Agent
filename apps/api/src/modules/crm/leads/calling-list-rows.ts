// apps/api/src/modules/crm/leads/calling-list-rows.ts — owner: Bhushan (calling lists, migration 0194).
// Turns an uploaded CSV into calling-list rows. No database: what the file itself gets wrong is decided here; numbers already on a
// list or marked "do not call" are decided by the upload route.
import { AppError, CALLING_LIST_MAX_ROWS, freeTextNoS3, type CallingSkippedRow } from '@dsa/contracts';
import { parseCsvBuffer } from '../../../csv/csv-parser';
import { normalizeMobile } from './normalizer';

export interface CallingRow {
  /** Data row number, counting from 1 (blank lines are not counted). */
  rowNumber: number;
  fullName: string;
  mobileE164: string;
}

export interface PreparedCallingRows {
  totalRows: number;
  rows: CallingRow[];
  skipped: CallingSkippedRow[];
}

/** Headers accepted for each column, compared without case, spaces or punctuation. */
const NAME_HEADERS = ['name', 'fullname', 'customername', 'contactname'];
const MOBILE_HEADERS = [
  'mobile',
  'mobilenumber',
  'mobileno',
  'phone',
  'phonenumber',
  'phoneno',
  'contact',
  'contactnumber',
];

const key = (header: string) => header.toLowerCase().replace(/[^a-z]/g, '');

/** The parser prefixes a quote to a value that starts like a formula, which every "+91…" number does. */
const unquote = (value: string) => value.replace(/^'/, '').trim();

function mobileOf(raw: string): string | null {
  try {
    // Spreadsheets write a long number as 9.19877E+11; that has lost digits and is refused like any other bad number.
    return normalizeMobile(unquote(raw).replace(/\./g, ''));
  } catch (err) {
    if (err instanceof AppError) return null;
    throw err;
  }
}

export function prepareCallingRows(file: Buffer): PreparedCallingRows {
  const parsed = parseCsvBuffer(file, CALLING_LIST_MAX_ROWS);
  const nameColumn = parsed.headers.find((h) => NAME_HEADERS.includes(key(h)));
  const mobileColumn = parsed.headers.find((h) => MOBILE_HEADERS.includes(key(h)));
  if (!nameColumn || !mobileColumn) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'The file needs a header row with a "name" column and a "mobile" column.',
      [{ field: 'file', issue: 'MISSING_COLUMNS' }],
    );
  }
  if (parsed.totalRows === 0) {
    throw AppError.of('VALIDATION_ERROR', 'The file has a header row but no names.', [
      { field: 'file', issue: 'FILE_EMPTY' },
    ]);
  }
  // The parser allows one row over its limit before it stops; hold the limit exactly.
  if (parsed.totalRows > CALLING_LIST_MAX_ROWS) {
    throw AppError.of('VALIDATION_ERROR', `A calling list takes at most ${CALLING_LIST_MAX_ROWS} rows.`, [
      { field: 'file', issue: 'MAX_ROWS_EXCEEDED' },
    ]);
  }

  const rows: CallingRow[] = [];
  const skipped: CallingSkippedRow[] = [];
  const seen = new Set<string>();
  parsed.allRows.forEach((row, index) => {
    const rowNumber = index + 1;
    const fullName = (row[nameColumn] ?? '').trim();
    if (fullName.length < 2 || fullName.length > 200 || freeTextNoS3(fullName)) {
      skipped.push({ rowNumber, reason: 'INVALID_NAME' });
      return;
    }
    const mobileE164 = mobileOf(row[mobileColumn] ?? '');
    if (!mobileE164) {
      skipped.push({ rowNumber, reason: 'INVALID_MOBILE' });
      return;
    }
    if (seen.has(mobileE164)) {
      skipped.push({ rowNumber, reason: 'DUPLICATE_IN_FILE' });
      return;
    }
    seen.add(mobileE164);
    rows.push({ rowNumber, fullName, mobileE164 });
  });
  return { totalRows: parsed.totalRows, rows, skipped };
}

/** Shares `ids` between `userIds` in turn, so the counts differ by one at most. */
export function shareOut(ids: readonly string[], userIds: readonly string[]): Map<string, string[]> {
  const shares = new Map<string, string[]>(userIds.map((u) => [u, []]));
  ids.forEach((id, i) => shares.get(userIds[i % userIds.length]!)!.push(id));
  return shares;
}
