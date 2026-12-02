// packages/contracts/src/reason-masters.ts — owner: Bhushan (task P4-01 of the multi-lender plan; migration 0113).
// Enquiry stage and reason masters: the tenant's lists of why a lead was lost (not interested, disqualified, qualified but not
// converted, rejected by a lender), picked from a dropdown instead of typed, so the owner can count lost leads by reason. And the
// enquiry outcome a telecaller or RM records on a lead (interested, not interested, follow up). Added 2026-12-02 (Contracts §15).
//   API-RSN-001 GET   /v1/reason-masters?type=&includeRetired=   any staff with lead.read or config.manage
//   API-RSN-002 POST  /v1/reason-masters                         config.manage; Idempotency-Key
//   API-RSN-003 PATCH /v1/reason-masters/{id}                    config.manage; If-Match (label, active, sortOrder)
//   API-LEAD-018 GET  /v1/leads/{id}/enquiry-history             lead.read on the lead (the follow-up thread)
// A retired reason (active false) stays readable, and old leads still show it, but a new pick of it is refused with 422.
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

/** The four reason lists. The same list is the CHECK on reason_master.reason_type (migration 0113). */
export const REASON_TYPES = ['NOT_INTERESTED', 'DISQUALIFIED', 'GO_NOT_CONVERTED', 'LENDER_REJECT'] as const;
export type ReasonType = (typeof REASON_TYPES)[number];
export const ReasonTypeSchema = z.enum(REASON_TYPES);

export const REASON_TYPE_LABELS: Record<ReasonType, string> = {
  NOT_INTERESTED: 'Not interested',
  DISQUALIFIED: 'Disqualified',
  GO_NOT_CONVERTED: 'Qualified, not converted',
  LENDER_REJECT: 'Lender rejected',
};

/** The enquiry outcome on a lead. The same list is the CHECK on lead.enquiry_outcome (migration 0113). */
export const ENQUIRY_OUTCOMES = ['INTERESTED', 'NOT_INTERESTED', 'FOLLOW_UP'] as const;
export type EnquiryOutcome = (typeof ENQUIRY_OUTCOMES)[number];
export const EnquiryOutcomeSchema = z.enum(ENQUIRY_OUTCOMES);

export const ENQUIRY_OUTCOME_LABELS: Record<EnquiryOutcome, string> = {
  INTERESTED: 'Interested',
  NOT_INTERESTED: 'Not interested',
  FOLLOW_UP: 'Follow up',
};

/** What a row of the follow-up thread records: an enquiry outcome, or a disqualification with its reason. */
export const ENQUIRY_HISTORY_OUTCOMES = [...ENQUIRY_OUTCOMES, 'DISQUALIFIED'] as const;
export type EnquiryHistoryOutcome = (typeof ENQUIRY_HISTORY_OUTCOMES)[number];

/** Where a thread row came from: the lead form, a logged call, or the disqualify transition. */
export const ENQUIRY_HISTORY_SOURCES = ['LEAD_UPDATE', 'CALL_OUTCOME', 'TRANSITION'] as const;
export type EnquiryHistorySource = (typeof ENQUIRY_HISTORY_SOURCES)[number];

/** A reason id: rsn_ and a ULID (the seeded defaults use the same form). */
export const ReasonIdSchema = z.string().regex(/^rsn_[0-9A-HJKMNP-TV-Z]{26}$/, 'must be a rsn_ identifier');

const label = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .refine((s) => !freeTextNoS3(s), 'must not contain identity, account or date-of-birth values');

/** A reason code: upper case letters, digits and underscores, 2 to 40 characters. */
export const ReasonCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Z0-9][A-Z0-9_]{1,39}$/, 'use upper case letters, digits and _ (2 to 40 characters)');

/** POST /v1/reason-masters (Idempotency-Key). */
export const ReasonMasterCreateSchema = z
  .object({
    reasonType: ReasonTypeSchema,
    code: ReasonCodeSchema,
    label,
    sortOrder: z.number().int().min(0).max(9999).default(100),
  })
  .strict();
export type ReasonMasterCreate = z.infer<typeof ReasonMasterCreateSchema>;

/** PATCH /v1/reason-masters/{id} (If-Match). The type and code never change: old leads keep pointing at the same meaning. */
export const ReasonMasterPatchSchema = z
  .object({
    label: label.optional(),
    active: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
  })
  .strict()
  .refine((v) => v.label !== undefined || v.active !== undefined || v.sortOrder !== undefined, {
    message: 'Nothing to change',
  });
export type ReasonMasterPatch = z.infer<typeof ReasonMasterPatchSchema>;

export const ReasonMasterListQuerySchema = z
  .object({
    type: ReasonTypeSchema.optional(),
    includeRetired: z.enum(['true', 'false']).optional(),
  })
  .passthrough();

export const ReasonMasterSchema = z.object({
  id: z.string(),
  reasonType: ReasonTypeSchema,
  code: z.string(),
  label: z.string(),
  active: z.boolean(),
  sortOrder: z.number().int(),
  lockVersion: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ReasonMaster = z.infer<typeof ReasonMasterSchema>;

export const LeadEnquiryHistoryEntrySchema = z.object({
  id: z.string(),
  leadId: z.string(),
  outcome: z.enum(ENQUIRY_HISTORY_OUTCOMES),
  reasonId: z.string().nullable(),
  reasonType: ReasonTypeSchema.nullable(),
  reasonCode: z.string().nullable(),
  reasonLabel: z.string().nullable(),
  nextFollowUpAt: z.string().nullable(),
  note: z.string().nullable(),
  source: z.enum(ENQUIRY_HISTORY_SOURCES),
  actorId: z.string(),
  occurredAt: z.string(),
});
export type LeadEnquiryHistoryEntry = z.infer<typeof LeadEnquiryHistoryEntrySchema>;

/** The note on an enquiry outcome (lead update); the same S3 guard as every free-text box. */
export const EnquiryNoteSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((s) => !freeTextNoS3(s), 'must not contain identity, account or date-of-birth values');

/** Which reason list an outcome or action picks from. NOT_INTERESTED needs a reason; INTERESTED and FOLLOW_UP take none. */
export const REASON_TYPE_FOR_OUTCOME: Record<EnquiryOutcome, ReasonType | null> = {
  INTERESTED: null,
  NOT_INTERESTED: 'NOT_INTERESTED',
  FOLLOW_UP: null,
};

/** The reason lists the Disqualify action offers: a lead can be lost as not eligible or as not interested. */
export const DISQUALIFY_REASON_TYPES: readonly ReasonType[] = ['DISQUALIFIED', 'NOT_INTERESTED'];

/**
 * The coarse lead.disqualification_reason (fixed since migration 0003) a reason maps to, so the existing CHECK and reports keep
 * working: a not-interested reason is NOT_INTERESTED; DUPLICATE, UNREACHABLE and OTHER map to themselves; any other
 * disqualification reason (low credit score, income below norms, ...) means the lead is NOT_ELIGIBLE.
 */
export function coarseDisqualificationReason(
  reasonType: ReasonType,
  code: string,
): 'NOT_INTERESTED' | 'NOT_ELIGIBLE' | 'DUPLICATE' | 'UNREACHABLE' | 'OTHER' {
  if (reasonType === 'NOT_INTERESTED') return 'NOT_INTERESTED';
  if (code === 'DUPLICATE' || code === 'UNREACHABLE' || code === 'OTHER') return code;
  return 'NOT_ELIGIBLE';
}

/** The default lists every tenant starts with (migration 0113 seeds them; the API seeds a tenant that has none). */
export const DEFAULT_REASON_MASTERS: readonly {
  reasonType: ReasonType;
  code: string;
  label: string;
  sortOrder: number;
}[] = [
  { reasonType: 'NOT_INTERESTED', code: 'RATE_TOO_HIGH', label: 'Rate too high', sortOrder: 10 },
  {
    reasonType: 'NOT_INTERESTED',
    code: 'TOOK_LOAN_ELSEWHERE',
    label: 'Already took a loan elsewhere',
    sortOrder: 20,
  },
  {
    reasonType: 'NOT_INTERESTED',
    code: 'NO_LONGER_NEEDED',
    label: 'No longer needs the loan',
    sortOrder: 30,
  },
  { reasonType: 'NOT_INTERESTED', code: 'AMOUNT_TOO_LOW', label: 'Offered amount too low', sortOrder: 40 },
  {
    reasonType: 'NOT_INTERESTED',
    code: 'CHARGES_TOO_HIGH',
    label: 'Fees or charges too high',
    sortOrder: 50,
  },
  { reasonType: 'NOT_INTERESTED', code: 'OTHER', label: 'Other', sortOrder: 900 },
  { reasonType: 'DISQUALIFIED', code: 'LOW_CIBIL', label: 'Low CIBIL score', sortOrder: 10 },
  { reasonType: 'DISQUALIFIED', code: 'INCOME_TOO_LOW', label: 'Income below lender norms', sortOrder: 20 },
  { reasonType: 'DISQUALIFIED', code: 'AGE_OUT_OF_RANGE', label: 'Age outside lender norms', sortOrder: 30 },
  {
    reasonType: 'DISQUALIFIED',
    code: 'LOCATION_NOT_SERVICED',
    label: 'Location not serviced',
    sortOrder: 40,
  },
  {
    reasonType: 'DISQUALIFIED',
    code: 'DOCUMENTS_UNAVAILABLE',
    label: 'Documents not available',
    sortOrder: 50,
  },
  { reasonType: 'DISQUALIFIED', code: 'DUPLICATE', label: 'Duplicate lead', sortOrder: 60 },
  { reasonType: 'DISQUALIFIED', code: 'UNREACHABLE', label: 'Could not be reached', sortOrder: 70 },
  { reasonType: 'DISQUALIFIED', code: 'OTHER', label: 'Other', sortOrder: 900 },
  {
    reasonType: 'GO_NOT_CONVERTED',
    code: 'CUSTOMER_DROPPED',
    label: 'Customer stopped responding',
    sortOrder: 10,
  },
  {
    reasonType: 'GO_NOT_CONVERTED',
    code: 'DOCUMENTS_PENDING',
    label: 'Documents never received',
    sortOrder: 20,
  },
  {
    reasonType: 'GO_NOT_CONVERTED',
    code: 'CHOSE_ANOTHER_LENDER',
    label: 'Chose another DSA or bank',
    sortOrder: 30,
  },
  { reasonType: 'GO_NOT_CONVERTED', code: 'OTHER', label: 'Other', sortOrder: 900 },
  { reasonType: 'LENDER_REJECT', code: 'LOW_CIBIL', label: 'Low CIBIL score', sortOrder: 10 },
  { reasonType: 'LENDER_REJECT', code: 'POLICY_MISMATCH', label: 'Outside lender policy', sortOrder: 20 },
  {
    reasonType: 'LENDER_REJECT',
    code: 'INCOME_NOT_VERIFIED',
    label: 'Income could not be verified',
    sortOrder: 30,
  },
  { reasonType: 'LENDER_REJECT', code: 'HIGH_FOIR', label: 'Obligations too high (FOIR)', sortOrder: 40 },
  {
    reasonType: 'LENDER_REJECT',
    code: 'NEGATIVE_PROFILE',
    label: 'Negative profile or employer',
    sortOrder: 50,
  },
  { reasonType: 'LENDER_REJECT', code: 'OTHER', label: 'Other', sortOrder: 900 },
];
