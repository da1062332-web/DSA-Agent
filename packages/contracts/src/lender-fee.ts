// packages/contracts/src/lender-fee.ts — owner: Devyani (MOD-LNC, P4-09 lender fee tracking, migration 0143).
//
// A lender charges the borrower an IMD, a login fee or a processing fee before it will look at the file, and the
// case sits frozen at the bank until it is paid. Nothing in the CRM could show whether it had been, so it was
// discovered by phoning the bank.
//
// WHAT THIS SURFACE DELIBERATELY CANNOT DO. Under the RBI Digital Lending Directions a DSA must never collect, hold
// or route borrower loan money through its own accounts. Every schema here describes a payment made TO THE LENDER:
// there is no gateway reference, no settlement field and no DSA-side receipt, and no endpoint in P4-09 accepts a
// payment. The absence is the design, not an omission to be filled in later.
//
// Amounts follow Contracts §5 ({ amount, currency }, amount a string). The column behind them is numeric(18,2) in
// rupees rather than integer paise: paise is right for commission, which this system computes and which must
// reconcile to the paisa against a lender's statement, whereas a fee is recorded as the lender reported it and never
// enters commission arithmetic. sanction_offer (P4-10) set the same precedent for a recorded rather than derived
// amount.
import { z } from 'zod';
import { DateOnlySchema } from './date-only';
import { IdSchema } from './ids';
import { MoneySchema } from './money';
import { freeTextNoS3 } from './s3-text';

/**
 * How long an unpaid fee is left alone before it is chased. One number, shared by the reminder job, the screen's
 * badge and the tests, so a change cannot leave the three disagreeing about what "overdue" means.
 */
export const LENDER_FEE_REMINDER_AFTER_DAYS = 3;

/** IMD is the Initial Money Deposit; LOGIN opens the file; PROCESSING is the lender's own fee on sanction. */
export const LENDER_FEE_TYPES = ['IMD', 'PROCESSING', 'LOGIN', 'OTHER'] as const;
export type LenderFeeType = (typeof LENDER_FEE_TYPES)[number];
export const LenderFeeTypeEnum = z.enum(LENDER_FEE_TYPES);

/**
 * How the borrower settled it with the lender. CASH_AT_BANK is the borrower paying the branch directly. There is no
 * mode that routes the money through the DSA, because no such mode is permitted.
 */
export const LENDER_FEE_MODES = ['CHEQUE', 'ONLINE', 'DD', 'CASH_AT_BANK', 'OTHER'] as const;
export type LenderFeeMode = (typeof LENDER_FEE_MODES)[number];
export const LenderFeeModeEnum = z.enum(LENDER_FEE_MODES);

/**
 * EXPECTED: the lender has asked for it. PAID: it reached the lender. REFUNDED: it reached the lender and came
 * back, which is why it keeps its paid date. WAIVED: the lender dropped it, or it was recorded in error — a fee is
 * never deleted, so WAIVED is how a mistake is retired with its author still visible.
 */
export const LENDER_FEE_STATUSES = ['EXPECTED', 'PAID', 'REFUNDED', 'WAIVED'] as const;
export type LenderFeeStatus = (typeof LENDER_FEE_STATUSES)[number];
export const LenderFeeStatusEnum = z.enum(LENDER_FEE_STATUSES);

/** The two statuses that mean money actually moved, and therefore carry a date. */
export const LENDER_FEE_DATED_STATUSES: readonly LenderFeeStatus[] = ['PAID', 'REFUNDED'];

/**
 * The LENDER's receipt reference, never the DSA's, and never a UTR.
 *
 * `freeTextNoS3` refuses anything account-shaped (9 to 18 digits), PAN-shaped, Aadhaar-shaped or a date of birth.
 * That means a bare numeric UTR is rejected with 422, which is intended: CLAUDE.md keeps UTR, loan account and bank
 * details out of the MVP entirely. A real lender reference carries letters — HDFC/IMD/2026/8842 — and passes. The
 * same rule is a CHECK on the column, so an import or a backfill that never reaches this schema cannot store one
 * either.
 */
export const LenderFeeReceiptRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((s) => !freeTextNoS3(s), 'must not contain identity, account or UTR-shaped numbers');

const LenderFeeNotesSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');

/**
 * A status that says money moved must say when, and one that says it did not must not pretend otherwise. The column
 * carries the same rule as a CHECK; stating it here too turns a database error into a named field and a 422.
 */
const datedStatusRule = (
  value: { status?: LenderFeeStatus; paidOn?: string | null },
  ctx: z.RefinementCtx,
): void => {
  if (!value.status) return;
  const needsDate = LENDER_FEE_DATED_STATUSES.includes(value.status);
  const hasDate = value.paidOn !== null && value.paidOn !== undefined;
  if (needsDate && !hasDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['paidOn'],
      message: `a ${value.status} fee must carry the date it reached the lender`,
    });
  }
  if (!needsDate && hasDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['paidOn'],
      message: `a ${value.status} fee has no payment date`,
    });
  }
};

export const CreateLenderFeeInputSchema = z
  .object({
    feeType: LenderFeeTypeEnum,
    amount: MoneySchema,
    mode: LenderFeeModeEnum.nullish(),
    receiptRef: LenderFeeReceiptRefSchema.nullish(),
    paidOn: DateOnlySchema.nullish(),
    /** A fee is normally recorded the moment the lender asks for it, before anyone has paid anything. */
    status: LenderFeeStatusEnum.default('EXPECTED'),
    notes: LenderFeeNotesSchema.nullish(),
  })
  .superRefine(datedStatusRule);
export type CreateLenderFeeInput = z.infer<typeof CreateLenderFeeInputSchema>;

/**
 * Every field optional: the card edits one thing at a time under If-Match. The dated-status rule cannot run here —
 * a PATCH may set `status` without `paidOn`, or the reverse — so the service applies it to the merged row, which is
 * the only place both values are known.
 */
export const UpdateLenderFeeInputSchema = z
  .object({
    feeType: LenderFeeTypeEnum,
    amount: MoneySchema,
    mode: LenderFeeModeEnum.nullable(),
    receiptRef: LenderFeeReceiptRefSchema.nullable(),
    paidOn: DateOnlySchema.nullable(),
    status: LenderFeeStatusEnum,
    notes: LenderFeeNotesSchema.nullable(),
  })
  .partial();
export type UpdateLenderFeeInput = z.infer<typeof UpdateLenderFeeInputSchema>;

export const LenderFeeResponseSchema = z.object({
  id: IdSchema('lfee'),
  lenderCaseId: IdSchema('lcs'),
  feeType: LenderFeeTypeEnum,
  amount: MoneySchema,
  mode: LenderFeeModeEnum.nullable(),
  receiptRef: z.string().nullable(),
  paidOn: DateOnlySchema.nullable(),
  status: LenderFeeStatusEnum,
  notes: z.string().nullable(),
  /** The day the DSA learned the fee was due: the only date an unpaid fee has, and what overdue is measured from. */
  recordedOn: DateOnlySchema,
  /**
   * Derived from `recordedOn` against today, never stored: a stored flag would be a second source of truth and would
   * be wrong for as long as the reminder sweep had not run.
   */
  overdue: z.boolean(),
  lockVersion: z.number().int(),
});
export type LenderFeeResponse = z.infer<typeof LenderFeeResponseSchema>;

export const LenderFeeListResponseSchema = z.object({
  data: z.array(LenderFeeResponseSchema),
});
export type LenderFeeListResponse = z.infer<typeof LenderFeeListResponseSchema>;
