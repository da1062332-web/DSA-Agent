// packages/contracts/src/post-sanction.ts — owner: Devyani (MOD-SND, P4-10 post-sanction tracking, migration 0144).
//
// A sanction letter is not money. Between it and disbursal sit the conditions the bank attached, the documents it
// wants before (OTC) or after (PDD) releasing funds, an eNACH mandate and an e-signed agreement. Until now those
// lived in sanction.conditions as sentences, which nobody could chase.
//
// Amounts here follow Contracts §5 ({ amount, currency }, amount a string). sanction.ts predates that and uses bare
// numbers for the letter's own amount; this is new surface, so it takes the convention rather than the precedent.
import { z } from 'zod';
import { DateOnlySchema } from './date-only';
import { IdSchema } from './ids';
import { MoneySchema } from './money';

// ----------------------------------------------------------------------------
// Conditions
// ----------------------------------------------------------------------------

export const SANCTION_CONDITION_STATUSES = ['OPEN', 'MET', 'WAIVED'] as const;
export type SanctionConditionStatus = (typeof SANCTION_CONDITION_STATUSES)[number];
export const SanctionConditionStatusEnum = z.enum(SANCTION_CONDITION_STATUSES);

/** MANUAL: typed on the tab. LETTER: promoted from sanction.conditions. FEED: set by a lender status feed. */
export const SANCTION_CONDITION_SOURCES = ['MANUAL', 'LETTER', 'FEED'] as const;
export type SanctionConditionSource = (typeof SANCTION_CONDITION_SOURCES)[number];
export const SanctionConditionSourceEnum = z.enum(SANCTION_CONDITION_SOURCES);

export const CreateSanctionConditionInputSchema = z.object({
  text: z.string().min(1).max(2000),
  ownerUserId: IdSchema('usr').nullish(),
  dueDate: DateOnlySchema.nullish(),
  source: SanctionConditionSourceEnum.default('MANUAL'),
});
export type CreateSanctionConditionInput = z.infer<typeof CreateSanctionConditionInputSchema>;

/** Every field optional: the tab edits one thing at a time, under If-Match. */
export const UpdateSanctionConditionInputSchema = z
  .object({
    text: z.string().min(1).max(2000),
    status: SanctionConditionStatusEnum,
    ownerUserId: IdSchema('usr').nullable(),
    dueDate: DateOnlySchema.nullable(),
  })
  .partial();
export type UpdateSanctionConditionInput = z.infer<typeof UpdateSanctionConditionInputSchema>;

export const SanctionConditionResponseSchema = z.object({
  id: IdSchema('scnd'),
  sanctionId: IdSchema('snc'),
  text: z.string(),
  status: SanctionConditionStatusEnum,
  ownerUserId: IdSchema('usr').nullable(),
  dueDate: DateOnlySchema.nullable(),
  /** Derived from dueDate against today, never stored: a stored flag is wrong whenever the sweep has not run. */
  overdue: z.boolean(),
  metAt: z.string().nullable(),
  metBy: z.string().nullable(),
  source: SanctionConditionSourceEnum,
  lockVersion: z.number().int(),
});
export type SanctionConditionResponse = z.infer<typeof SanctionConditionResponseSchema>;

// ----------------------------------------------------------------------------
// OTC and PDD documents
// ----------------------------------------------------------------------------

/** OTC is wanted before the money moves and blocks disbursal; PDD is owed afterwards and does not. */
export const OTC_PDD_KINDS = ['OTC', 'PDD'] as const;
export type OtcPddKind = (typeof OTC_PDD_KINDS)[number];
export const OtcPddKindEnum = z.enum(OTC_PDD_KINDS);

export const OTC_PDD_STATUSES = ['PENDING', 'RECEIVED', 'WAIVED'] as const;
export type OtcPddStatus = (typeof OTC_PDD_STATUSES)[number];
export const OtcPddStatusEnum = z.enum(OTC_PDD_STATUSES);

export const CreateOtcPddItemInputSchema = z.object({
  kind: OtcPddKindEnum,
  description: z.string().min(1).max(2000),
  dueDate: DateOnlySchema.nullish(),
});
export type CreateOtcPddItemInput = z.infer<typeof CreateOtcPddItemInputSchema>;

export const UpdateOtcPddItemInputSchema = z
  .object({
    description: z.string().min(1).max(2000),
    status: OtcPddStatusEnum,
    dueDate: DateOnlySchema.nullable(),
    /** Set when the document is uploaded. An original the DSA never scans stays RECEIVED with no document. */
    documentId: IdSchema('doc').nullable(),
  })
  .partial();
export type UpdateOtcPddItemInput = z.infer<typeof UpdateOtcPddItemInputSchema>;

export const OtcPddItemResponseSchema = z.object({
  id: IdSchema('opdd'),
  sanctionId: IdSchema('snc'),
  kind: OtcPddKindEnum,
  description: z.string(),
  status: OtcPddStatusEnum,
  dueDate: DateOnlySchema.nullable(),
  overdue: z.boolean(),
  documentId: IdSchema('doc').nullable(),
  receivedAt: z.string().nullable(),
  receivedBy: z.string().nullable(),
  lockVersion: z.number().int(),
});
export type OtcPddItemResponse = z.infer<typeof OtcPddItemResponseSchema>;

// ----------------------------------------------------------------------------
// The final offer
// ----------------------------------------------------------------------------

/** What was agreed after negotiation, where it differs from the letter. Every term optional; the sanction is the
 *  fallback for anything not settled here. */
export const SaveSanctionOfferInputSchema = z.object({
  finalAmount: MoneySchema.nullish(),
  finalTenureMonths: z.number().int().min(1).nullish(),
  finalRateValue: z.number().positive().nullish(),
  finalRateType: z.enum(['FIXED', 'FLOATING']).nullish(),
  emiAmount: MoneySchema.nullish(),
  processingFee: MoneySchema.nullish(),
  acceptedOn: DateOnlySchema.nullish(),
  notes: z.string().max(4000).nullish(),
});
export type SaveSanctionOfferInput = z.infer<typeof SaveSanctionOfferInputSchema>;

export const SanctionOfferResponseSchema = z.object({
  id: IdSchema('soff'),
  sanctionId: IdSchema('snc'),
  finalAmount: MoneySchema.nullable(),
  finalTenureMonths: z.number().int().nullable(),
  finalRateValue: z.number().nullable(),
  finalRateType: z.enum(['FIXED', 'FLOATING']).nullable(),
  emiAmount: MoneySchema.nullable(),
  processingFee: MoneySchema.nullable(),
  acceptedOn: DateOnlySchema.nullable(),
  notes: z.string().nullable(),
  lockVersion: z.number().int(),
});
export type SanctionOfferResponse = z.infer<typeof SanctionOfferResponseSchema>;

// ----------------------------------------------------------------------------
// Mandate and e-signature
// ----------------------------------------------------------------------------

/** NOT_REQUIRED is a real answer: a top-up against an existing mandate needs no new one, and saying so stops it
 *  being chased for the rest of the case's life. */
export const MANDATE_STATUSES = ['NOT_STARTED', 'INITIATED', 'REGISTERED', 'FAILED', 'NOT_REQUIRED'] as const;
export type MandateStatus = (typeof MANDATE_STATUSES)[number];
export const MandateStatusEnum = z.enum(MANDATE_STATUSES);

export const ESIGN_STATUSES = ['NOT_STARTED', 'SENT', 'SIGNED', 'DECLINED', 'NOT_REQUIRED'] as const;
export type EsignStatus = (typeof ESIGN_STATUSES)[number];
export const EsignStatusEnum = z.enum(ESIGN_STATUSES);

export const UpdatePostSanctionStateInputSchema = z
  .object({
    mandateStatus: MandateStatusEnum,
    /** The bank's or NPCI's reference for the mandate. Never an account number: the S3 validator refuses those. */
    mandateReference: z.string().max(100).nullable(),
    esignStatus: EsignStatusEnum,
  })
  .partial();
export type UpdatePostSanctionStateInput = z.infer<typeof UpdatePostSanctionStateInputSchema>;

export const PostSanctionStateResponseSchema = z.object({
  sanctionId: IdSchema('snc'),
  mandateStatus: MandateStatusEnum,
  mandateReference: z.string().nullable(),
  esignStatus: EsignStatusEnum,
  esignCompletedAt: z.string().nullable(),
  lockVersion: z.number().int(),
});
export type PostSanctionStateResponse = z.infer<typeof PostSanctionStateResponseSchema>;
