// apps/api/src/modules/reconciliation/mapped-statement-parser.ts — owner: Devyani (MOD-REC, P2-02).
//
// parseCsvFeed decides which column holds what by looking for the words "loan", "account", "customer", "commission"
// or "disburs" in the header row. A lender that words its header differently is read wrongly, in silence, and the
// number that comes out is what the DSA believes it was paid.
//
// This reads the same file against a mapping a person stated once for that lender. It is used only when such a
// mapping exists; a lender without one keeps the old path untouched, so nothing that reconciles today changes.
//
// Nothing here guesses. A column it cannot find, a date it cannot read in the stated format, or a bracketed amount
// from a lender that said it writes a minus — each is an error naming the row, never a value quietly substituted.
import {
  AppError,
  normaliseStatementHeader,
  type NegativeNotation,
  type StatementColumnMap,
  type StatementDateFormat,
} from '@dsa/contracts';
import type { ParsedStatementLine, ParseResult } from './statement-parser';

export interface StatementMappingForParse {
  columnMap: StatementColumnMap;
  dateFormat: StatementDateFormat;
  negativeNotation: NegativeNotation;
  hasHeaderRow: boolean;
}

/** One CSV row into its fields, honouring quoted fields that contain commas. */
export function splitCsvRow(row: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < row.length; i++) {
    const ch = row[i]!;
    if (quoted) {
      if (ch === '"') {
        if (row[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(field.trim());
      field = '';
    } else {
      field += ch;
    }
  }
  out.push(field.trim());
  return out;
}

/**
 * An amount, read the way this lender writes one.
 *
 * A reversal reaches the DSA as a negative. If the lender says it writes one with a minus and the file holds
 * (1,234.00), that is refused rather than read as a positive: turning money taken back into money received is the
 * error this whole task exists to catch, and a wrong number here is worse than a failed import.
 */
export function parseAmount(raw: string, notation: NegativeNotation, field: string, rowNo: number): number {
  const text = raw.trim();
  if (text === '') return 0;

  const bracketed = /^\((.*)\)$/.exec(text);
  if (bracketed) {
    if (notation !== 'BRACKETS') {
      throw AppError.of(
        'VALIDATION_ERROR',
        `Row ${rowNo}: ${field} is written in brackets, but this banking partner is set to write a negative with a minus. Check the mapping before trusting the file.`,
        [{ field, issue: 'UNEXPECTED_BRACKETED_AMOUNT' }],
      );
    }
    return -Math.abs(toNumber(bracketed[1]!, field, rowNo));
  }

  return toNumber(text, field, rowNo);
}

function toNumber(text: string, field: string, rowNo: number): number {
  // Grouping commas, rupee signs and spaces are presentation; a stray letter is not, and is refused.
  const cleaned = text.replace(/[,\s₹]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    throw AppError.of('VALIDATION_ERROR', `Row ${rowNo}: ${field} is not a number (${text}).`, [
      { field, issue: 'NOT_A_NUMBER' },
    ]);
  }
  return Number(cleaned);
}

const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

/**
 * A date, read in the format this lender states.
 *
 * Never sniffed: a day-first date read month-first is a valid but wrong date on twelve days of every month, and
 * nothing downstream would flag it. The same reasoning as the MIS import in P1-07.
 */
export function parseStatementDate(raw: string, format: StatementDateFormat, rowNo: number): string {
  const text = raw.trim();
  const fail = (): never => {
    throw AppError.of('VALIDATION_ERROR', `Row ${rowNo}: paidOn is not a ${format} date (${text}).`, [
      { field: 'paidOn', issue: 'NOT_A_DATE' },
    ]);
  };

  let y: string | undefined;
  let m: string | undefined;
  let d: string | undefined;

  if (format === 'YYYY-MM-DD') {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!parts) fail();
    [, y, m, d] = parts!;
  } else if (format === 'DD-MMM-YYYY') {
    const parts = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(text);
    if (!parts) fail();
    d = parts![1]!.padStart(2, '0');
    m = MONTHS[parts![2]!.toLowerCase()];
    y = parts![3];
    if (!m) fail();
  } else {
    const separator = format === 'DD/MM/YYYY' ? '/' : '-';
    const parts = new RegExp(`^(\\d{1,2})\\${separator}(\\d{1,2})\\${separator}(\\d{4})$`).exec(text);
    if (!parts) fail();
    d = parts![1]!.padStart(2, '0');
    m = parts![2]!.padStart(2, '0');
    y = parts![3];
  }

  const iso = `${y}-${m}-${d}`;
  // A format can match and still name a day that does not exist, such as 31-02-2026.
  const asDate = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(asDate.getTime()) || asDate.toISOString().slice(0, 10) !== iso) fail();
  return iso;
}

/**
 * A lender's CSV statement, read against its own mapping.
 *
 * Returns the same ParseResult shape as parseCsvFeed, so everything downstream — the import, the matching, the
 * totals — is unchanged. Only the reading of the file differs.
 */
export function parseMappedCsvFeed(content: string, mapping: StatementMappingForParse): ParseResult {
  const rows = content
    .split(/\r?\n/)
    .map((row) => row.trim())
    .filter((row) => row !== '');

  if (rows.length === 0) {
    throw AppError.of('VALIDATION_ERROR', 'Empty statement file.');
  }

  // Header text -> the field it holds, compared without case or spacing.
  const wanted = new Map<string, string>();
  for (const [header, field] of Object.entries(mapping.columnMap)) {
    wanted.set(normaliseStatementHeader(header), field);
  }

  const columnOf = new Map<string, number>();
  let firstDataRow = 0;

  if (mapping.hasHeaderRow) {
    const headers = splitCsvRow(rows[0]!);
    headers.forEach((header, index) => {
      const field = wanted.get(normaliseStatementHeader(header));
      if (field) columnOf.set(field, index);
    });
    firstDataRow = 1;

    const missing = [...wanted.values()].filter((field) => !columnOf.has(field));
    if (missing.length > 0) {
      throw AppError.of(
        'VALIDATION_ERROR',
        `The file does not hold the columns this banking partner's mapping names: ${missing.join(', ')}. The mapping or the file has changed.`,
        missing.map((field) => ({ field, issue: 'COLUMN_NOT_IN_FILE' })),
      );
    }
  } else {
    // Without a header row the map's keys are 1-based column numbers, stated by the same person.
    for (const [key, field] of Object.entries(mapping.columnMap)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 1) {
        throw AppError.of(
          'VALIDATION_ERROR',
          `This banking partner's file has no header row, so every mapping key must be a column number; "${key}" is not.`,
          [{ field: key, issue: 'NOT_A_COLUMN_NUMBER' }],
        );
      }
      columnOf.set(field, index - 1);
    }
  }

  const at = (fields: string[], field: string): string => {
    const index = columnOf.get(field);
    return index === undefined ? '' : (fields[index] ?? '');
  };

  const lines: ParsedStatementLine[] = [];
  let totalDisbursed = 0;
  let totalCommission = 0;
  let totalTaxDeducted = 0;

  for (let i = firstDataRow; i < rows.length; i++) {
    const fields = splitCsvRow(rows[i]!);
    // The row number a person would count in the file, so an error names what they can see.
    const rowNo = i + 1;

    const disbursedAmount = parseAmount(
      at(fields, 'disbursedAmount'),
      mapping.negativeNotation,
      'disbursedAmount',
      rowNo,
    );
    const commissionAmount = parseAmount(
      at(fields, 'commissionAmount'),
      mapping.negativeNotation,
      'commissionAmount',
      rowNo,
    );
    const taxDeducted = columnOf.has('taxDeducted')
      ? parseAmount(at(fields, 'taxDeducted'), mapping.negativeNotation, 'taxDeducted', rowNo)
      : 0;

    const loanAccount = at(fields, 'loanAccount').trim();
    if (loanAccount === '') {
      throw AppError.of(
        `VALIDATION_ERROR`,
        `Row ${rowNo}: loanAccount is empty, so the line cannot be matched.`,
        [{ field: 'loanAccount', issue: 'REQUIRED' }],
      );
    }

    lines.push({
      loanAccount,
      customerName: at(fields, 'customerName').trim(),
      disbursedAmount,
      commissionAmount,
      taxDeducted,
      paidOn: parseStatementDate(at(fields, 'paidOn'), mapping.dateFormat, rowNo),
      ...(columnOf.has('rawRowRef') ? { rawRowRef: at(fields, 'rawRowRef') } : {}),
    });

    totalDisbursed += disbursedAmount;
    totalCommission += commissionAmount;
    totalTaxDeducted += taxDeducted;
  }

  return {
    format: 'CSV',
    lines,
    totalDisbursed,
    totalCommission,
    totalTaxDeducted,
    netCommission: totalCommission - totalTaxDeducted,
  };
}
