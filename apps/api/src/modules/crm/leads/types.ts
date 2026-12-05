// apps/api/src/modules/crm/leads/types.ts — owner: Dev 5 (MOD-04 Leads)
import {
  CursorQuery,
  EnquiryNoteSchema,
  EnquiryOutcomeSchema,
  MoneySchema,
  PreferredLanguageSchema,
  ReasonIdSchema,
  type EnquiryOutcome,
  type LeadScoreReason,
  type Money,
} from '@dsa/contracts';
import { z } from 'zod';

export const PRODUCT_CATEGORIES = ['PL', 'BL', 'MSME', 'LAP', 'HL', 'VL', 'GL', 'EL', 'OTHER'] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];
export const ProductCategorySchema = z.enum(PRODUCT_CATEGORIES);

export const LEAD_SOURCES = [
  'WALK_IN',
  'PHONE',
  'WEBSITE',
  'REFERRAL',
  'CAMPAIGN',
  'API',
  'OTHER',
  // P4-02 (migration 0114): the ad platforms a lead-source connector receives from.
  'FACEBOOK',
  'GOOGLE_ADS',
  'JUSTDIAL',
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const LeadSourceSchema = z.enum(LEAD_SOURCES);

export const LEAD_PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type LeadPriority = (typeof LEAD_PRIORITIES)[number];
export const LeadPrioritySchema = z.enum(LEAD_PRIORITIES);

export const LEAD_STATES = [
  'NEW',
  'CONTACT_ATTEMPTED',
  'IN_PROGRESS',
  'QUALIFIED',
  'CONVERTED',
  'DISQUALIFIED',
  'NOT_CONTACTABLE',
  'MERGED',
  'ARCHIVED',
] as const;
export type LeadState = (typeof LEAD_STATES)[number];
export const LeadStateSchema = z.enum(LEAD_STATES);

export const DUPLICATE_FLAGS = ['NONE', 'POSSIBLE', 'EXACT', 'ATTRIBUTION_CONFLICT'] as const;
export type DuplicateFlag = (typeof DUPLICATE_FLAGS)[number];
export const DuplicateFlagSchema = z.enum(DUPLICATE_FLAGS);

export const DISQUALIFICATION_REASONS = [
  'NOT_INTERESTED',
  'NOT_ELIGIBLE',
  'DUPLICATE',
  'UNREACHABLE',
  'OTHER',
] as const;
export type DisqualificationReason = (typeof DISQUALIFICATION_REASONS)[number];
export const DisqualificationReasonSchema = z.enum(DISQUALIFICATION_REASONS);

export const APPLICANT_TYPES = [
  'SALARIED',
  'SELF_EMPLOYED_PROFESSIONAL',
  'SELF_EMPLOYED_BUSINESS',
  'NON_INDIVIDUAL',
] as const;
export type ApplicantType = (typeof APPLICANT_TYPES)[number];
export const ApplicantTypeSchema = z.enum(APPLICANT_TYPES);

export const CONSENT_PURPOSES = [
  'CONTACT',
  'LOAN_PROCESSING',
  'SHARE_WITH_LENDER',
  'VERIFICATION_CHECK',
  'MARKETING',
] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];
export const ConsentPurposeSchema = z.enum(CONSENT_PURPOSES);

export const CONSENT_CHANNELS = ['IN_PERSON', 'PHONE', 'WEB_FORM', 'EMAIL', 'OTP', 'DOCUMENT'] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];
export const ConsentChannelSchema = z.enum(CONSENT_CHANNELS);

export const LeadConsentInputSchema = z.object({
  purpose: ConsentPurposeSchema.default('CONTACT'),
  purposeTarget: z.string().nullable().optional(),
  noticeVersion: z
    .string()
    .regex(/^[a-zA-Z0-9._-]{2,40}$/, 'noticeVersion must match ^[a-zA-Z0-9._-]{2,40}$'),
  channel: ConsentChannelSchema,
  evidenceRef: z.string().nullable().optional(),
});
export type LeadConsentInput = z.infer<typeof LeadConsentInputSchema>;

/** P4-03: a year of birth (never a full date of birth). The service also refuses a year after the current one. */
export const BirthYearSchema = z.number().int().min(1900).max(2100);

export const CreateLeadInputSchema = z.object({
  fullName: z.string().min(2).max(200),
  mobile: z.string().min(8).max(25),
  email: z.string().email().nullable().optional(),
  productCategory: ProductCategorySchema,
  indicativeAmount: MoneySchema.nullable().optional(),
  pincode: z
    .string()
    .regex(/^[1-9][0-9]{5}$/, 'pincode must be 6 digits')
    .nullable()
    .optional(),
  branchId: z.string().min(1),
  source: LeadSourceSchema,
  subSource: z.string().max(100).nullable().optional(),
  campaign: z.string().max(100).nullable().optional(),
  utm: z.record(z.string(), z.unknown()).nullable().optional(),
  connectorId: z.string().nullable().optional(),
  priority: LeadPrioritySchema.optional().default('MEDIUM'),
  tags: z.array(z.string()).optional().default([]),
  /** P3-01: routes the lead to a telecaller queue serving this language (migration 0116). */
  preferredLanguage: PreferredLanguageSchema.nullable().optional(),
  /** P4-03 (M-115): the year of birth, when the form asks; with the name and pincode it finds a possible repeat borrower. */
  birthYear: BirthYearSchema.nullable().optional(),
  consent: LeadConsentInputSchema,
});
export type CreateLeadInput = z.infer<typeof CreateLeadInputSchema>;

export const UpdateLeadInputSchema = z.object({
  fullName: z.string().min(2).max(200).optional(),
  email: z.string().email().nullable().optional(),
  indicativeAmount: MoneySchema.nullable().optional(),
  pincode: z
    .string()
    .regex(/^[1-9][0-9]{5}$/)
    .nullable()
    .optional(),
  priority: LeadPrioritySchema.optional(),
  tags: z.array(z.string()).optional(),
  nextFollowUpAt: z.string().datetime().nullable().optional(),
  qualApplicantType: ApplicantTypeSchema.nullable().optional(),
  qualRequestedAmount: MoneySchema.nullable().optional(),
  qualTenureMonths: z.number().int().min(1).max(480).nullable().optional(),
  qualPurposeCode: z.string().nullable().optional(),
  preferredLanguage: PreferredLanguageSchema.nullable().optional(),
  /** P4-03 (M-115): the year of birth (not the date of birth). */
  birthYear: BirthYearSchema.nullable().optional(),
  /** P4-01: the enquiry outcome. NOT_INTERESTED needs reasonId (a NOT_INTERESTED reason); FOLLOW_UP needs nextFollowUpAt. */
  enquiryOutcome: EnquiryOutcomeSchema.optional(),
  reasonId: ReasonIdSchema.nullable().optional(),
  /** P4-01: a short note kept on the follow-up thread with the outcome. */
  enquiryNote: EnquiryNoteSchema.optional(),
});
export type UpdateLeadInput = z.infer<typeof UpdateLeadInputSchema>;

export const LeadTransitionInputSchema = z.object({
  transitionCode: z.enum(['T-LEAD-01', 'T-LEAD-02', 'T-LEAD-04', 'T-LEAD-05', 'T-LEAD-06', 'T-LEAD-07']),
  reasonCode: z.string().nullable().optional(),
  disqualificationReason: DisqualificationReasonSchema.nullable().optional(),
  /** P4-01: T-LEAD-05 only. A DISQUALIFIED or NOT_INTERESTED reason; disqualificationReason is then derived from it. */
  reasonId: ReasonIdSchema.optional(),
  nextFollowUpAt: z.string().datetime().nullable().optional(),
  qualification: z
    .object({
      applicantType: ApplicantTypeSchema,
      requestedAmount: MoneySchema,
      tenureMonths: z.number().int().min(1).max(480).nullable().optional(),
      purposeCode: z.string().nullable().optional(),
      /** TC-WF3-003: the applicant's monthly income in INR, carried to the customer profile at conversion. */
      monthlyIncome: z.number().nonnegative().max(1_000_000_000).nullable().optional(),
    })
    .optional(),
});
export type LeadTransitionInput = z.infer<typeof LeadTransitionInputSchema>;

export const AssignLeadInputObjectSchema = z.object({
  toUserId: z.string().nullable().optional(),
  toQueueId: z.string().nullable().optional(),
  reasonCode: z
    .enum(['AUTO_ROUTING', 'ROUTING_FALLBACK', 'MANUAL', 'REBALANCE', 'OWNER_INACTIVE'])
    .default('MANUAL'),
  transferOpenTasks: z.boolean().optional(),
});

export const AssignLeadInputSchema = AssignLeadInputObjectSchema.refine(
  (data) => (data.toUserId == null) !== (data.toQueueId == null),
  {
    message: 'Exactly one of toUserId or toQueueId must be provided',
  },
);
export type AssignLeadInput = z.infer<typeof AssignLeadInputSchema>;

export const ConvertLeadInputSchema = z.object({
  customerId: z.string().nullable().optional(),
});
export type ConvertLeadInput = z.infer<typeof ConvertLeadInputSchema>;

export const LeadListQuerySchema = CursorQuery.extend({
  'filter[state]': z.string().optional(),
  state: z.string().optional(),
  'filter[ownerUserId]': z.string().optional(),
  ownerUserId: z.string().optional(),
  'filter[branchId]': z.string().optional(),
  branchId: z.string().optional(),
  /** P4-02: -score lists the best leads first (score, then newest); the default is newest first. */
  sort: z.enum(['-createdAt', '-score']).optional(),
});
export type LeadListQuery = z.infer<typeof LeadListQuerySchema>;

export interface MaskedLeadResource {
  id: string;
  tenantId: string;
  branchId: string;
  fullName: string;
  mobileMasked: string;
  emailMasked: string | null;
  productCategory: ProductCategory;
  indicativeAmount: Money | null;
  pincode: string | null;
  /** P3-01: ISO 639-1 upper case (EN, HI, MR, …), or null when not asked. */
  preferredLanguage: string | null;
  /** P4-03 (M-115): the year of birth, or null when not asked. */
  birthYear: number | null;
  source: string;
  subSource: string | null;
  campaign: string | null;
  utm: Record<string, unknown> | null;
  connectorId: string | null;
  state: LeadState;
  ownerUserId: string | null;
  ownerQueueId: string | null;
  priority: LeadPriority;
  customerId: string | null;
  applicationId: string | null;
  duplicateFlag: DuplicateFlag;
  duplicateCandidateIds: string[];
  contactAttempts: number;
  tags: string[];
  nextFollowUpAt: string | null;
  qualApplicantType: ApplicantType | null;
  qualRequestedAmount: Money | null;
  qualTenureMonths: number | null;
  qualPurposeCode: string | null;
  disqualificationReason: DisqualificationReason | null;
  /** P4-01 (M-113): INTERESTED, NOT_INTERESTED or FOLLOW_UP; null until recorded. */
  enquiryOutcome: EnquiryOutcome | null;
  /** P4-01 (M-113): the reason picked for NOT_INTERESTED or the disqualification. */
  reasonId: string | null;
  /** P4-02 (M-114): 0-100, null until scored; scoreReasons explains every point. */
  score: number | null;
  scoreReasons: LeadScoreReason[];
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface LeadConversionResult {
  leadId: string;
  customerId: string;
  applicationId: string;
  status: 'CONVERTED';
}
