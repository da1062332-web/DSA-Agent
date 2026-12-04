// packages/contracts/src/lender-statement-mapping.ts — owner: Devyani (MOD-REC, P2-02, migration 0146).
//
// A lender's monthly remittance statement says what it actually paid the DSA. Today the parser decides which column
// holds what by looking for the words "loan", "account", "customer", "commission" or "disburs" in the header row.
// A bank that words its header differently is read wrongly, in silence, and the number that comes out is what the
// DSA believes it was paid.
//
// This is the mapping a person states once per lender, so the guessing stops. Same shape and same reasoning as
// lender-mis-mapping (P1-07): a file format is a fact about the sender, not something to infer per row.
import { z } from 'zod';
import { IdSchema } from './ids';

/**
 * The fields a parsed statement line must end up with — the shape of ParsedStatementLine in statement-parser.ts.
 *
 * Kept here rather than as a database CHECK so that adding a field later is a contracts change reviewed by Vaibhav
 * rather than a migration against a live column.
 */
export const STATEMENT_TARGET_FIELDS = [
  'loanAccount',
  'customerName',
  'disbursedAmount',
  'commissionAmount',
  'taxDeducted',
  'paidOn',
  'rawRowRef',
] as const;
export type StatementTargetField = (typeof STATEMENT_TARGET_FIELDS)[number];
export const StatementTargetFieldEnum = z.enum(STATEMENT_TARGET_FIELDS);

/**
 * The fields a statement line cannot be built without.
 *
 * Every one of them is NOT NULL on lender_statement_line and none has a default, so a mapping that omits one
 * produces rows the database refuses — halfway through an import, after some have already been written. taxDeducted
 * defaults to 0 and rawRowRef is optional, so neither is required here.
 */
export const REQUIRED_STATEMENT_FIELDS: readonly StatementTargetField[] = [
  'loanAccount',
  'customerName',
  'disbursedAmount',
  'commissionAmount',
  'paidOn',
];

/** Stated per lender, never sniffed per row. Same list as the MIS mapping, so a tenant meets one vocabulary. */
export const STATEMENT_DATE_FORMATS = ['DD-MM-YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD', 'DD-MMM-YYYY'] as const;
export type StatementDateFormat = (typeof STATEMENT_DATE_FORMATS)[number];
export const StatementDateFormatEnum = z.enum(STATEMENT_DATE_FORMATS);

/**
 * How this lender writes a reversal.
 *
 * MINUS: -1234.00. BRACKETS: (1234.00), the accounting convention Excel applies by default. A clawback reaches the
 * DSA as a negative line, so reading a bracketed one as a positive turns money taken back into money received —
 * the error this whole task exists to catch. There is no safe default to guess, which is why it is stated.
 */
export const NEGATIVE_NOTATIONS = ['MINUS', 'BRACKETS'] as const;
export type NegativeNotation = (typeof NEGATIVE_NOTATIONS)[number];
export const NegativeNotationEnum = z.enum(NEGATIVE_NOTATIONS);

/** Header text in the lender's file → the field it holds. */
export const StatementColumnMapSchema = z.record(z.string().trim().min(1).max(200), StatementTargetFieldEnum);
export type StatementColumnMap = z.infer<typeof StatementColumnMapSchema>;

/**
 * How a header in the lender's file is matched against the stated map.
 *
 * One definition, here, used by the parser that reads the file and by the screen that states the map: the screen
 * warns about exactly the collisions the parser would hit. A bank that writes "Loan A/c" one month and "Loan  a/c"
 * the next is the same column, and a mapping that stopped working over a changed capital letter would be read as
 * the lender having sent nothing.
 */
export const normaliseStatementHeader = (value: string): string =>
  value.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * A map is only usable if it names every required field exactly once.
 *
 * Both halves matter. A missing field fails the import partway through; two headers pointing at the same field is
 * ambiguous, and picking one silently is how a statement gets read with the wrong column of money.
 */
const columnMapRule = (map: StatementColumnMap, ctx: z.RefinementCtx): void => {
  const targets = Object.values(map);

  for (const field of REQUIRED_STATEMENT_FIELDS) {
    if (!targets.includes(field)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['columnMap'],
        message: `No column is mapped to ${field}, and a statement line cannot be built without it.`,
      });
    }
  }

  const seen = new Set<string>();
  for (const target of targets) {
    if (seen.has(target)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['columnMap'],
        message: `Two columns are mapped to ${target}; the import cannot choose between them.`,
      });
    }
    seen.add(target);
  }
};

export const SaveLenderStatementMappingInputSchema = z
  .object({
    columnMap: StatementColumnMapSchema,
    dateFormat: StatementDateFormatEnum.default('DD-MM-YYYY'),
    negativeNotation: NegativeNotationEnum.default('MINUS'),
    hasHeaderRow: z.boolean().default(true),
    /** Which sheet of a workbook holds the statement. Null means the first. Ignored for CSV and MT940. */
    sheetName: z.string().trim().min(1).max(200).nullish(),
  })
  .superRefine((value, ctx) => columnMapRule(value.columnMap, ctx));
export type SaveLenderStatementMappingInput = z.infer<typeof SaveLenderStatementMappingInputSchema>;

export const LenderStatementMappingResponseSchema = z.object({
  id: IdSchema('lsm'),
  lenderId: IdSchema('lnd'),
  columnMap: StatementColumnMapSchema,
  dateFormat: StatementDateFormatEnum,
  negativeNotation: NegativeNotationEnum,
  hasHeaderRow: z.boolean(),
  sheetName: z.string().nullable(),
  /** Bumped on every save, so an imported statement can record which version of the mapping read it. */
  version: z.number().int(),
  lastImportAt: z.string().nullable(),
  lockVersion: z.number().int(),
});
export type LenderStatementMappingResponse = z.infer<typeof LenderStatementMappingResponseSchema>;
