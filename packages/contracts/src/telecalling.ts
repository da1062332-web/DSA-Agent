// packages/contracts/src/telecalling.ts — owner: Bhushan (task P3-01 of the multi-lender plan; migration 0116).
// Telecaller flow: a lead's preferred language, the call outcome a telecaller logs on a lead, and the handover of an interested
// lead to the branch relationship manager. Added 2026-12-01 (Contracts §15).
import { z } from 'zod';
import { ACTIVITY_OUTCOME_CODES } from './activity';
import { freeTextNoS3 } from './s3-text';

/** ISO 639-1, upper case. The same list is the CHECK on lead.preferred_language and work_queue.languages (migration 0116). */
export const PREFERRED_LANGUAGES = ['EN', 'HI', 'MR', 'KN', 'TA', 'TE', 'GU', 'BN', 'ML', 'PA'] as const;
export type PreferredLanguage = (typeof PREFERRED_LANGUAGES)[number];
export const PreferredLanguageSchema = z.enum(PREFERRED_LANGUAGES);

export const PREFERRED_LANGUAGE_LABELS: Record<PreferredLanguage, string> = {
  EN: 'English',
  HI: 'Hindi',
  MR: 'Marathi',
  KN: 'Kannada',
  TA: 'Tamil',
  TE: 'Telugu',
  GU: 'Gujarati',
  BN: 'Bengali',
  ML: 'Malayalam',
  PA: 'Punjabi',
};

/** Outcomes where the customer did not speak to the telecaller: the lead counts a contact attempt and stays unreached. */
export const UNREACHED_CALL_OUTCOMES = ['NO_ANSWER', 'BUSY', 'SWITCHED_OFF', 'WRONG_NUMBER'] as const;

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !freeTextNoS3(s), 'must not contain identity, account or date-of-birth values');

/** POST /v1/leads/{id}/call-outcomes (If-Match, Idempotency-Key). */
export const CallOutcomeInputSchema = z
  .object({
    outcomeCode: z.enum(ACTIVITY_OUTCOME_CODES),
    note: safeText(1000).optional(),
    /** Why the number is wrong, or what "other" means; short text. Not interested takes reasonId instead (P4-01). */
    reason: safeText(200).optional(),
    /** P4-01: required with NOT_INTERESTED, and only with it: an active reason from the tenant's "Not interested" list. */
    reasonId: z
      .string()
      .regex(/^rsn_[0-9A-HJKMNP-TV-Z]{26}$/, 'must be a rsn_ identifier')
      .optional(),
    /** Required with CALLBACK_REQUESTED: when to call back, with its offset (the web sends India time, +05:30). */
    callbackAt: z.string().datetime({ offset: true }).optional(),
    durationSeconds: z.number().int().min(0).max(86_400).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.outcomeCode === 'CALLBACK_REQUESTED' && !v.callbackAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['callbackAt'],
        message: 'A callback needs a date and time',
      });
    }
    if (v.outcomeCode !== 'CALLBACK_REQUESTED' && v.callbackAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['callbackAt'],
        message: 'A callback time goes only with CALLBACK_REQUESTED',
      });
    }
    if (v.outcomeCode === 'NOT_INTERESTED' && !v.reasonId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reasonId'],
        message: 'Choose why the customer is not interested',
      });
    }
    if (v.outcomeCode !== 'NOT_INTERESTED' && v.reasonId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reasonId'],
        message: 'A reason from the list goes only with Not interested',
      });
    }
  });
export type CallOutcomeInput = z.infer<typeof CallOutcomeInputSchema>;

/** POST /v1/leads/{id}/handover (If-Match, Idempotency-Key). Without toUserId the branch RM with the fewest open leads is chosen. */
export const LeadHandoverInputSchema = z
  .object({
    toUserId: z.string().min(3).max(64).optional(),
    note: safeText(500).optional(),
  })
  .strict();
export type LeadHandoverInput = z.infer<typeof LeadHandoverInputSchema>;

/** India Standard Time is UTC+05:30 all year; the tenants' business timezone. */
export const IST_OFFSET_MINUTES = 330;

/** The handover follow-up is due at 10:00 India time on the next calendar day (India time) after `now`. */
export function handoverFollowUpDueAt(now: Date): Date {
  const local = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  const dueLocalMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1, 10, 0, 0);
  return new Date(dueLocalMs - IST_OFFSET_MINUTES * 60_000);
}

/** A date (YYYY-MM-DD) and time (HH:mm) read as India time, as an ISO string with the +05:30 offset. */
export function istLocalToIso(date: string, time: string): string {
  return `${date}T${time}:00+05:30`;
}
