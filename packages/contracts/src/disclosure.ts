// packages/contracts/src/disclosure.ts — fee and interest disclosure (RBI NBFC RBC Second Amendment Directions 2026, 101N, in force
// 2027-01-01) and the customer's receipt of the lender's Key Facts Statement. Migration 0174. Added 2026-12-08 (additive, Contracts §15).
//   POST /v1/applications/{id}/fee-disclosures (Idem)   record that the customer was shown a lender's rate, fees and EMI range
//   GET  /v1/applications/{id}/fee-disclosures          the disclosures of a file, newest first
//   POST /v1/sanctions/{id}/kfs-receipts (Idem)         record that the customer received the KFS of a sanction
//   GET  /v1/sanctions/{id}/kfs-receipts                the receipts of a sanction, newest first
import { z } from 'zod';
import { DateOnlySchema } from './date-only';
import { IdSchema } from './ids';
import { MoneySchema } from './money';
import { freeTextNoS3 } from './s3-text';

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');
const Bps = z.number().int().min(0).max(10_000);

export const FEE_DISCLOSURE_CHANNELS = [
  'IN_PERSON',
  'PHONE',
  'VIDEO_CALL',
  'EMAIL',
  'WHATSAPP',
  'SMS',
] as const;
export type FeeDisclosureChannel = (typeof FEE_DISCLOSURE_CHANNELS)[number];

/** Figures typed in when the lender has no match result on this file (or the lender quoted others). Rates in basis points. */
export const DisclosedTermsSchema = z
  .object({
    rateMinBps: Bps,
    rateMaxBps: Bps,
    processingFeeBps: Bps.nullable().optional(),
    processingFee: MoneySchema.nullable().optional(),
    emiMin: MoneySchema.nullable().optional(),
    emiMax: MoneySchema.nullable().optional(),
  })
  .strict()
  .superRefine((t, ctx) => {
    if (t.rateMaxBps < t.rateMinBps)
      ctx.addIssue({ code: 'custom', path: ['rateMaxBps'], message: 'must be at least rateMinBps' });
  });

/**
 * The customer was shown a lender's interest rate range, processing fee and EMI range for this file. Without `terms` the API copies
 * the figures from the latest lender match result for that lender; with `terms` they are recorded as given. `disclosedAt` defaults to
 * now and may not be in the future. `evidenceRef` points at what shows it (a signed sheet, a message id), never an identity number.
 */
export const RecordFeeDisclosureSchema = z
  .object({
    lenderId: IdSchema('lnd'),
    channel: z.enum(FEE_DISCLOSURE_CHANNELS),
    disclosedAt: z.string().datetime().optional(),
    otherCharges: text(1, 500).optional(),
    evidenceRef: text(3, 512),
    terms: DisclosedTermsSchema.optional(),
  })
  .strict();
export type RecordFeeDisclosureInput = z.input<typeof RecordFeeDisclosureSchema>;

export const FeeDisclosureSchema = z.object({
  id: IdSchema('fdc'),
  applicationId: IdSchema('app'),
  lenderId: IdSchema('lnd'),
  /** Set when the figures were copied from a lender match; null when typed in. */
  matchRunId: z.string().nullable(),
  policyId: z.string().nullable(),
  rateMinBps: z.number().int(),
  rateMaxBps: z.number().int(),
  processingFeeBps: z.number().int().nullable(),
  processingFee: MoneySchema.nullable(),
  emiMin: MoneySchema.nullable(),
  emiMax: MoneySchema.nullable(),
  otherCharges: z.string().nullable(),
  channel: z.enum(FEE_DISCLOSURE_CHANNELS),
  disclosedAt: z.string().datetime(),
  evidenceRef: z.string(),
  recordedBy: z.string(),
  recordedAt: z.string().datetime(),
});
export type FeeDisclosure = z.infer<typeof FeeDisclosureSchema>;

export const KFS_RECEIPT_CHANNELS = [
  'IN_PERSON',
  'EMAIL',
  'WHATSAPP',
  'SMS',
  'LENDER_PORTAL',
  'COURIER',
] as const;
export type KfsReceiptChannel = (typeof KFS_RECEIPT_CHANNELS)[number];

/** The customer received the lender's Key Facts Statement for this sanction. `receivedOn` may not be in the future. */
export const RecordKfsReceiptSchema = z
  .object({
    receivedOn: DateOnlySchema,
    channel: z.enum(KFS_RECEIPT_CHANNELS),
    kfsReference: text(2, 120).optional(),
    evidenceRef: text(3, 512),
  })
  .strict();
export type RecordKfsReceiptInput = z.input<typeof RecordKfsReceiptSchema>;

export const KfsReceiptSchema = z.object({
  id: IdSchema('kfr'),
  sanctionId: z.string(),
  receivedOn: z.string(),
  channel: z.enum(KFS_RECEIPT_CHANNELS),
  kfsReference: z.string().nullable(),
  evidenceRef: z.string(),
  recordedBy: z.string(),
  recordedAt: z.string().datetime(),
});
export type KfsReceipt = z.infer<typeof KfsReceiptSchema>;

/** Readable text of the submission refusal, shared by the API and the web. */
export const FEE_DISCLOSURE_MISSING_TEXT =
  'Record that the customer was shown this lender’s interest rate and fees before the file is submitted (RBI 101N).';
