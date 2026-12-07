// packages/contracts/src/visit-plan.ts — owner: Bhushan (task F-06, field visit planning). Added 2026-12-08 (Contracts §15), additive.
// A field RM plans the day's visits to leads and loan applications, marks each visited (a VISIT activity, with a location only when the
// RM agrees to share it) or missed (with a reason). Managers read planned against done for their people.
// A visit's subject is a LEAD or a LOAN_APPLICATION: those are the records a follow-up task can be linked to (migration 0030).
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

export const VISIT_SUBJECT_TYPES = ['LEAD', 'LOAN_APPLICATION'] as const;
export type VisitSubjectType = (typeof VISIT_SUBJECT_TYPES)[number];

export const VISIT_STATUSES = ['PLANNED', 'DONE', 'MISSED', 'CANCELLED'] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD.');
const freeText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((t) => !freeTextNoS3(t), {
      message: 'Free-text fields must not contain PAN, Aadhaar, account number or date of birth patterns.',
    });

export const CreateVisitPlanSchema = z
  .object({
    visitDate: isoDate,
    subjectType: z.enum(VISIT_SUBJECT_TYPES),
    subjectId: z.string().min(1).max(64),
    /** The visit's place in the day's order, 1 first. Omitted: after the last visit already planned for the day. */
    plannedSlot: z.number().int().min(1).max(50).optional(),
  })
  .strict();
export type CreateVisitPlanInput = z.infer<typeof CreateVisitPlanSchema>;

/** Reorder a PLANNED visit, or cancel it. */
export const UpdateVisitPlanSchema = z
  .object({
    plannedSlot: z.number().int().min(1).max(50).optional(),
    status: z.literal('CANCELLED').optional(),
  })
  .strict()
  .refine((v) => v.plannedSlot !== undefined || v.status !== undefined, { message: 'Nothing to change.' });
export type UpdateVisitPlanInput = z.infer<typeof UpdateVisitPlanSchema>;

export const VisitLocationSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyM: z.number().positive().max(100000).optional(),
  })
  .strict();

export const MarkVisitedSchema = z
  .object({
    note: freeText(1, 500).optional(),
    /** The RM agreed to share where the visit happened. A location without it is dropped, never stored. */
    locationConsent: z.boolean().optional(),
    location: VisitLocationSchema.optional(),
  })
  .strict();
export type MarkVisitedInput = z.infer<typeof MarkVisitedSchema>;

export const MarkMissedSchema = z.object({ reason: freeText(3, 200) }).strict();
export type MarkMissedInput = z.infer<typeof MarkMissedSchema>;

export const ListVisitPlansQuerySchema = z.object({
  date: isoDate,
  /** Another RM's plan: needs attendance.manage, within the caller's scope. Omitted: the caller's own. */
  ownerUserId: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
export type ListVisitPlansQuery = z.infer<typeof ListVisitPlansQuerySchema>;

export const VisitSummaryQuerySchema = z.object({ date: isoDate });
export type VisitSummaryQuery = z.infer<typeof VisitSummaryQuerySchema>;

export const VisitPlanSchema = z.object({
  id: z.string(),
  ownerUserId: z.string(),
  visitDate: isoDate,
  subjectType: z.enum(VISIT_SUBJECT_TYPES),
  subjectId: z.string(),
  plannedSlot: z.number().int(),
  status: z.enum(VISIT_STATUSES),
  activityId: z.string().nullable(),
  visitedAt: z.string().nullable(),
  missReason: z.string().nullable(),
  /** Present only when the RM agreed to share the location when marking the visit. */
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  accuracyM: z.number().nullable(),
  lockVersion: z.number().int(),
});
export type VisitPlanResource = z.infer<typeof VisitPlanSchema>;

export const VisitSummaryRowSchema = z.object({
  ownerUserId: z.string(),
  planned: z.number().int(),
  done: z.number().int(),
  missed: z.number().int(),
  cancelled: z.number().int(),
});
export type VisitSummaryRow = z.infer<typeof VisitSummaryRowSchema>;
