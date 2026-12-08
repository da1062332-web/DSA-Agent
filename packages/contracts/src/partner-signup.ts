// Partner self-onboarding (task F-09; owner Bhushan; migration 0172): an invite link a staff member sends, the public sign-up form behind it,
// and the owner's approval. Shared by the API and the web app.
import { z } from 'zod';
import { containsS2SensitiveData } from './activity';
import { CONNECTOR_TYPES } from './connector';
import { IdSchema } from './ids';
import { freeTextNoS3 } from './s3-text';

/** The version of the partner code of conduct and agreement the sign-up page shows. A sign-up must name it to be accepted. */
export const PARTNER_AGREEMENT_VERSION = 'PARTNER-2026-12';

const noIdentifiers = (s: string) => !freeTextNoS3(s);
const NO_IDENTIFIERS = 'must not contain identity or account numbers';

/** POST /v1/partner-invites (connector.manage; Idempotency-Key). Branch and relationship owner default to the sender's own. */
export const CreatePartnerInviteSchema = z
  .object({
    inviteeHint: z.string().min(2).max(100).refine(noIdentifiers, NO_IDENTIFIERS).optional(),
    branchId: IdSchema('br').optional(),
    relationshipOwnerUserId: IdSchema('usr').optional(),
    expiresInDays: z.number().int().min(1).max(30).default(7),
  })
  .strict();
export type CreatePartnerInviteInput = z.infer<typeof CreatePartnerInviteSchema>;

/** The invite as the sender gets it. `url` carries the one-time token and is shown once: only its hash is stored. */
export const PartnerInviteSchema = z.object({
  id: z.string(),
  url: z.string(),
  inviteeHint: z.string().nullable(),
  branchId: z.string(),
  relationshipOwnerUserId: z.string(),
  expiresAt: z.string(),
  version: z.number().int().nonnegative(),
});
export type PartnerInvite = z.infer<typeof PartnerInviteSchema>;

/** GET /public/v1/partner-signups/{token}: what the sign-up page shows before the form. */
export const PartnerInviteInfoSchema = z.object({
  organisationName: z.string(),
  agreementVersion: z.string(),
  expiresAt: z.string(),
});
export type PartnerInviteInfo = z.infer<typeof PartnerInviteInfoSchema>;

/**
 * POST /public/v1/partner-signups. The invite token proves the partner was sent the link (there is no one-time code by SMS). The bank
 * account number is read once, kept only as its last four digits with the IFSC, and never returned or logged. `website` is a honeypot.
 */
export const SubmitPartnerSignupSchema = z.object({
  token: z.string().min(20).max(100),
  connectorType: z.enum(CONNECTOR_TYPES),
  legalName: z
    .string()
    .min(3)
    .max(255)
    .refine((s) => !containsS2SensitiveData(s), 'must not contain sensitive account or PAN patterns'),
  contactPerson: z.string().min(2).max(100).refine(noIdentifiers, NO_IDENTIFIERS),
  mobileE164: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Must be a valid E.164 mobile number'),
  email: z.string().email(),
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Invalid Indian PAN format (e.g. ABCDE1234F)'),
  gstin: z
    .string()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Invalid GSTIN format')
    .optional()
    .nullable(),
  addressLine: z.string().min(5).max(300).refine(noIdentifiers, NO_IDENTIFIERS),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'Must be a 6 digit pincode'),
  accountNumber: z.string().regex(/^[0-9]{9,18}$/, 'Must be 9 to 18 digits'),
  ifsc: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC'),
  agreementAccepted: z.literal(true),
  agreementVersion: z.literal(PARTNER_AGREEMENT_VERSION),
  website: z.string().max(0).optional(),
});
export type SubmitPartnerSignupInput = z.infer<typeof SubmitPartnerSignupSchema>;

export const PARTNER_SIGNUP_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

/** A sign-up as the approver sees it. PAN and account are always masked; mobile and email are masked in the list and full in the detail. */
export const PartnerSignupSchema = z.object({
  id: z.string(),
  status: z.enum(PARTNER_SIGNUP_STATUSES),
  connectorType: z.string(),
  legalName: z.string(),
  contactPerson: z.string(),
  mobile: z.string(),
  email: z.string(),
  panMasked: z.string(),
  gstin: z.string().nullable(),
  addressLine: z.string(),
  pincode: z.string(),
  accountMasked: z.string(),
  ifsc: z.string(),
  agreementVersion: z.string(),
  agreementAcceptedAt: z.string(),
  inviteeHint: z.string().nullable(),
  branchId: z.string(),
  relationshipOwnerUserId: z.string(),
  decisionReason: z.string().nullable(),
  decidedAt: z.string().nullable(),
  connectorId: z.string().nullable(),
  createdAt: z.string(),
  version: z.number().int().nonnegative(),
});
export type PartnerSignup = z.infer<typeof PartnerSignupSchema>;

export const ListPartnerSignupsQuerySchema = z.object({
  status: z.enum(PARTNER_SIGNUP_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});
export type ListPartnerSignupsQuery = z.infer<typeof ListPartnerSignupsQuerySchema>;

/** POST /v1/partner-signups/{id}/approval (partner_signup.approve; If-Match, Idempotency-Key). A rejection says why. */
export const DecidePartnerSignupSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVE') }).strict(),
  z
    .object({
      decision: z.literal('REJECT'),
      reason: z.string().min(3).max(500).refine(noIdentifiers, NO_IDENTIFIERS),
    })
    .strict(),
]);
export type DecidePartnerSignupInput = z.infer<typeof DecidePartnerSignupSchema>;

/** GET /portal/v1/referral-link: the partner's own link for customers. `path` is the web path; the page adds the site address. */
export const PartnerReferralLinkSchema = z.object({
  path: z.string(),
  active: z.boolean(),
  submissions: z.number().int().nonnegative(),
});
export type PartnerReferralLink = z.infer<typeof PartnerReferralLinkSchema>;
