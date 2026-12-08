// Customer feedback after disbursement (task F-07; owner Prathamesh, built by Bhushan 2026-12-08; migration 0177). One question (0 to 10 and an
// optional comment) on a public page behind a signed, single-use link the customer receives a set number of days after the loan is disbursed.
// Shared by the API and the web app.
import { z } from 'zod';
import { IdSchema } from './ids';
import { freeTextNoS3 } from './s3-text';

/** The message template a tenant writes and approves to send the link. Its body must use {{feedbackTokenLink}}. */
export const FEEDBACK_TEMPLATE_CODE = 'feedback.request';
/**
 * The variable that carries the link. The name contains "token" on purpose: the messaging send-guard redacts such variables before the message
 * is stored, so a member of staff reading the message log cannot open the customer's link and answer in their place.
 */
export const FEEDBACK_LINK_VARIABLE = 'feedbackTokenLink';
/** The one question, in the customer's words. */
export const FEEDBACK_QUESTION = 'How likely are you to recommend us to a friend or family member?';
/** A score at or below this, with a comment, goes to the review list for a person to decide whether it is a complaint. */
export const FEEDBACK_REVIEW_MAX_SCORE = 6;

const noIdentifiers = (s: string) => !freeTextNoS3(s);
const NO_IDENTIFIERS = 'must not contain identity or account numbers';

/** GET/PUT /v1/feedback/settings (config.manage). The link address is the web app's own address, set by the browser that saves it. */
export const FeedbackSettingsSchema = z.object({
  enabled: z.boolean(),
  delayDays: z.number().int().min(1).max(30),
  linkBaseUrl: z.string().nullable(),
  version: z.number().int().nonnegative(),
});
export type FeedbackSettings = z.infer<typeof FeedbackSettingsSchema>;

export const UpdateFeedbackSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    delayDays: z.number().int().min(1).max(30).optional(),
    linkBaseUrl: z
      .string()
      .max(200)
      .regex(
        /^https:\/\/[A-Za-z0-9.-]+(:\d+)?$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
        'Must be an https origin, with no path',
      )
      .optional(),
  })
  .strict();
export type UpdateFeedbackSettingsInput = z.infer<typeof UpdateFeedbackSettingsSchema>;

/** GET /public/v1/feedback/{token}: what the page shows before the question. */
export const PublicFeedbackViewSchema = z.object({
  businessName: z.string().nullable(),
  question: z.string(),
  answered: z.boolean(),
  expiresAt: z.string(),
});
export type PublicFeedbackView = z.infer<typeof PublicFeedbackViewSchema>;

/** POST /public/v1/feedback/{token}. The comment passes the shared S3 free-text check; `website` is a honeypot. */
export const SubmitFeedbackSchema = z
  .object({
    score: z.number().int().min(0).max(10),
    comment: z.string().trim().min(1).max(500).refine(noIdentifiers, NO_IDENTIFIERS).optional(),
    website: z.string().max(0).optional(),
  })
  .strict();
export type SubmitFeedbackInput = z.infer<typeof SubmitFeedbackSchema>;

export const FEEDBACK_GROUP_BY = ['BRANCH', 'RM', 'LENDER', 'MONTH'] as const;

/** GET /v1/feedback/report (report.read, branch scope). `from` and `to` are response dates, inclusive. */
export const FeedbackReportQuerySchema = z.object({
  groupBy: z.enum(FEEDBACK_GROUP_BY).default('BRANCH'),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type FeedbackReportQuery = z.infer<typeof FeedbackReportQuerySchema>;

/**
 * One group of answers. `distribution[n]` is how many answered n. Promoters answered 9 or 10, passives 7 or 8, detractors 0 to 6; `nps` is the
 * share of promoters less the share of detractors, in whole points, null with no answers. `average` has one decimal, as a string.
 */
export const FeedbackReportRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  sent: z.number().int().nonnegative(),
  responses: z.number().int().nonnegative(),
  average: z.string().nullable(),
  distribution: z.array(z.number().int().nonnegative()).length(11),
  promoters: z.number().int().nonnegative(),
  passives: z.number().int().nonnegative(),
  detractors: z.number().int().nonnegative(),
  nps: z.number().int().nullable(),
});
export type FeedbackReportRow = z.infer<typeof FeedbackReportRowSchema>;

export const FeedbackReportSchema = z.object({
  groupBy: z.enum(FEEDBACK_GROUP_BY),
  rows: z.array(FeedbackReportRowSchema),
  total: FeedbackReportRowSchema,
});
export type FeedbackReport = z.infer<typeof FeedbackReportSchema>;

export const FEEDBACK_REVIEW_STATES = ['TO_REVIEW', 'RAISED', 'DISMISSED'] as const;

/** A low score with a comment, waiting for a person to decide whether it is a complaint. */
export const FeedbackReviewItemSchema = z.object({
  id: z.string(),
  applicationId: z.string(),
  branchId: z.string(),
  ownerUserId: z.string(),
  lenderId: z.string().nullable(),
  score: z.number().int(),
  comment: z.string(),
  respondedAt: z.string(),
  reviewState: z.enum(FEEDBACK_REVIEW_STATES),
  complaintId: z.string().nullable(),
  reviewReason: z.string().nullable(),
  version: z.number().int().nonnegative(),
});
export type FeedbackReviewItem = z.infer<typeof FeedbackReviewItemSchema>;

export const ListFeedbackReviewsQuerySchema = z.object({
  state: z.enum(FEEDBACK_REVIEW_STATES).default('TO_REVIEW'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});
export type ListFeedbackReviewsQuery = z.infer<typeof ListFeedbackReviewsQuerySchema>;

/**
 * POST /v1/feedback/reviews/{id} (complaint.create; If-Match). RAISED names the complaint the reviewer opened from it; DISMISSED says why it is
 * not one.
 */
export const ReviewFeedbackSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('RAISED'), complaintId: IdSchema('grv') }).strict(),
  z
    .object({
      outcome: z.literal('DISMISSED'),
      reason: z.string().trim().min(3).max(300).refine(noIdentifiers, NO_IDENTIFIERS),
    })
    .strict(),
]);
export type ReviewFeedbackInput = z.infer<typeof ReviewFeedbackSchema>;
