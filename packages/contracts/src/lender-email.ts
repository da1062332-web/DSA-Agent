// packages/contracts/src/lender-email.ts — task F-05 (Prathamesh's lane, MOD-INT; built by Dipanshu). Added 2026-12-08, additive, Contracts §15.
// Lender status from email: many lenders send login confirmations, queries and sanctions by email. Each tenant has one inbound address (an email
// provider's signed inbound webhook posts to it); each lender has one rule saying how to read its emails: the sender domain, an optional subject
// phrase, the pattern of the lender's reference number, and the words that mean each status. A confident match on an automatic rule moves the case
// (status source EMAIL_PARSED); anything else waits in a review queue for a person to accept or reject.
//   API-LEM-001 GET  /v1/lender-email/inbox                 integration.read: the inbound address, whether it is on, and the secret's hint
//   API-LEM-002 POST /v1/lender-email/inbox/secret          integration.manage; Idempotency-Key: (re)issues the signing secret, shown ONCE
//   API-LEM-003 PUT  /v1/lender-email/inbox                 integration.manage; If-Match: switches the inbox on or off
//   API-LEM-004 GET  /v1/lenders/{id}/email-rule            integration.read
//   API-LEM-005 PUT  /v1/lenders/{id}/email-rule            integration.manage; If-Match when it already exists
//   API-LEM-006 GET  /v1/lender-emails                      lender_case.update_status or integration.manage: the review queue
//   API-LEM-007 GET  /v1/lender-emails/{id}                 the same
//   API-LEM-008 POST /v1/lender-emails/{id}/accept          lender_case.update_status; If-Match: applies the (corrected) case and status
//   API-LEM-009 POST /v1/lender-emails/{id}/reject          lender_case.update_status; If-Match
//   POST /public/v1/lender-email/inbound/{pathId}           no user token: X-Email-Timestamp and X-Email-Signature are the credential
// Only the parsed fields, the message id, the sender's domain and a masked excerpt are ever stored: never the body, never an address.
import { z } from 'zod';
import { IdSchema } from './ids';
import { LenderCaseStatusEnum } from './lender-case';
import { freeTextNoS3 } from './s3-text';

/** The case statuses an email may set. Never DRAFT, PACKAGE_READY or SUBMITTED: those follow the DSA's own steps (package, consent). */
export const LENDER_EMAIL_STATUSES = ['UNDER_PROCESSING', 'QUERY_RAISED', 'SANCTIONED', 'REJECTED'] as const;
export type LenderEmailStatus = (typeof LENDER_EMAIL_STATUSES)[number];
export const LenderEmailStatusEnum = z.enum(LENDER_EMAIL_STATUSES);

export const LENDER_EMAIL_STATES = ['PENDING', 'APPLIED', 'REJECTED'] as const;
export type LenderEmailState = (typeof LENDER_EMAIL_STATES)[number];

/**
 * Why an email is in the state it is in. Fixed codes, never text from the email.
 *   APPLIED_AUTOMATICALLY / APPLIED_BY_REVIEW / REJECTED_BY_REVIEW: the outcome.
 *   NO_RULE: no lender's rule matched the sender (and subject). AMBIGUOUS_RULE: more than one did.
 *   NO_REFERENCE / AMBIGUOUS_REFERENCE: the reference pattern found nothing, or several different references.
 *   NO_STATUS / AMBIGUOUS_STATUS: no status word, or words for several statuses.
 *   NO_CASE: no case of that lender carries the reference.
 *   NOT_AUTOMATIC: everything matched, but the rule asks for review.
 *   ALREADY_IN_STATUS: the case is already in that status. TRANSITION_REFUSED: the case cannot move there from where it is.
 *   APPLY_FAILED: the move was refused for another reason (a version conflict, a missing permission).
 */
export const LENDER_EMAIL_OUTCOMES = [
  'APPLIED_AUTOMATICALLY',
  'APPLIED_BY_REVIEW',
  'REJECTED_BY_REVIEW',
  'NO_RULE',
  'AMBIGUOUS_RULE',
  'NO_REFERENCE',
  'AMBIGUOUS_REFERENCE',
  'NO_STATUS',
  'AMBIGUOUS_STATUS',
  'NO_CASE',
  'NOT_AUTOMATIC',
  'ALREADY_IN_STATUS',
  'TRANSITION_REFUSED',
  'APPLY_FAILED',
] as const;
export type LenderEmailOutcome = (typeof LENDER_EMAIL_OUTCOMES)[number];

/** A sender domain: lower case, at least one dot, no scheme or path. */
const DOMAIN = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * A reference pattern is a regular expression run on the lender's subject and the start of the body. To keep a bad pattern from running for
 * minutes (catastrophic backtracking) it is short, has no back-references or look-arounds, and never repeats a group that itself repeats.
 * The first capturing group is the reference when there is one; otherwise the whole match.
 */
export function referencePatternProblem(pattern: string): string | null {
  if (pattern.length < 2 || pattern.length > 100) return 'must be 2 to 100 characters';
  if (/\\[1-9]|\\k</.test(pattern)) return 'must not use back-references';
  if (/\(\?[=!<]/.test(pattern)) return 'must not use look-arounds';
  if (/\([^)]*[*+{][^)]*\)[*+{]/.test(pattern)) return 'must not repeat a group that repeats';
  try {
    new RegExp(pattern, 'i');
  } catch {
    return 'is not a valid pattern';
  }
  if (new RegExp(pattern, 'i').test('')) return 'must not match empty text';
  return null;
}

const SafeWord = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');

export const PutLenderEmailRuleSchema = z
  .object({
    senderDomain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(DOMAIN, 'must be a domain such as lender.example.com'),
    /** Optional: a phrase the subject must contain (any letter case), to tell this lender's status emails from its newsletters. */
    subjectContains: SafeWord.nullable().optional(),
    referencePattern: z.string().superRefine((p, c) => {
      const problem = referencePatternProblem(p);
      if (problem) c.addIssue({ code: 'custom', message: `referencePattern ${problem}` });
    }),
    /** Words or phrases (any letter case) and the status each means, e.g. { "sanctioned": "SANCTIONED", "query": "QUERY_RAISED" }. */
    statusWords: z.record(z.string(), LenderEmailStatusEnum).superRefine((m, c) => {
      const words = Object.keys(m);
      if (words.length < 1 || words.length > 30)
        c.addIssue({ code: 'custom', message: 'between 1 and 30 status words' });
      for (const w of words) {
        if (!SafeWord.safeParse(w).success || w !== w.trim())
          c.addIssue({
            code: 'custom',
            message: 'each status word is 2 to 60 characters, trimmed, with no identity numbers',
          });
      }
    }),
    /** On: a confident match is applied at once. Off: every email of this lender waits for review. */
    automatic: z.boolean(),
    active: z.boolean(),
  })
  .strict();
export type PutLenderEmailRule = z.infer<typeof PutLenderEmailRuleSchema>;

export const LenderEmailRuleSchema = z.object({
  id: IdSchema('ler'),
  lenderId: z.string(),
  senderDomain: z.string(),
  subjectContains: z.string().nullable(),
  referencePattern: z.string(),
  statusWords: z.record(z.string(), LenderEmailStatusEnum),
  automatic: z.boolean(),
  active: z.boolean(),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type LenderEmailRule = z.infer<typeof LenderEmailRuleSchema>;

export const LenderEmailInboxSchema = z.object({
  configured: z.boolean(),
  active: z.boolean(),
  /** The path the email provider posts to, under the API's public base: /public/v1/lender-email/inbound/{pathId}. */
  inboundPath: z.string().nullable(),
  /** The last four characters of the signing secret, to tell which one the provider holds. */
  secretHint: z.string().nullable(),
  version: z.number().int().nullable(),
});
export type LenderEmailInbox = z.infer<typeof LenderEmailInboxSchema>;

/** The answer to issuing a secret: the only time the secret is shown. */
export const LenderEmailInboxSecretSchema = LenderEmailInboxSchema.extend({ signingSecret: z.string() });
export type LenderEmailInboxSecret = z.infer<typeof LenderEmailInboxSecretSchema>;

export const PutLenderEmailInboxSchema = z.object({ active: z.boolean() }).strict();

/** What the email provider (or the relay in front of it) posts, after its own parsing of the message. */
export const InboundLenderEmailPayloadSchema = z.object({
  messageId: z.string().trim().min(1).max(200),
  from: z.string().trim().min(3).max(320),
  subject: z.string().max(1000).default(''),
  text: z.string().max(200_000).default(''),
});
export type InboundLenderEmailPayload = z.infer<typeof InboundLenderEmailPayloadSchema>;

export const InboundLenderEmailSchema = z.object({
  id: IdSchema('lme'),
  messageId: z.string(),
  senderDomain: z.string(),
  receivedAt: z.string(),
  lenderId: z.string().nullable(),
  lenderName: z.string().nullable(),
  ruleId: z.string().nullable(),
  parsedReference: z.string().nullable(),
  parsedStatus: LenderEmailStatusEnum.nullable(),
  matchedCaseId: z.string().nullable(),
  /** Masked: identity, account and mobile numbers and addresses replaced. At most 300 characters of the subject and the body. */
  excerpt: z.string(),
  state: z.enum(LENDER_EMAIL_STATES),
  outcome: z.enum(LENDER_EMAIL_OUTCOMES),
  appliedStatus: LenderCaseStatusEnum.nullable(),
  resolvedBy: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  version: z.number().int(),
});
export type InboundLenderEmail = z.infer<typeof InboundLenderEmailSchema>;

export const LenderEmailListQuerySchema = z.object({
  state: z.enum(LENDER_EMAIL_STATES).optional(),
  lenderId: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});

export const AcceptLenderEmailSchema = z
  .object({
    /** The case to move; defaults to the suggested one. Must be a case of the email's lender. */
    caseId: z.string().min(3).max(40).optional(),
    /** The status to set; defaults to the parsed one. */
    status: LenderEmailStatusEnum.optional(),
  })
  .strict();

export const RejectLenderEmailSchema = z.object({}).strict();
