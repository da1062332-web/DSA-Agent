// packages/contracts/src/data-breach.ts — personal data breach register (DPDP Act 2023 s.8(6), DPDP Rules 2025; migration 0176). Added
// 2026-12-08 (additive, Contracts §15).
//   POST  /v1/data-breaches (Idem)          privacy.manage   record a breach as soon as it is known
//   GET   /v1/data-breaches                 privacy.manage   the register, newest detected first
//   GET   /v1/data-breaches/{id}            privacy.manage
//   PATCH /v1/data-breaches/{id} (If-Match) privacy.manage   containment, notices sent, closure
// The Board is intimated without delay and given a detailed report within 72 hours of detection; each affected person is informed.
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');

export const BREACH_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export const BREACH_DATA_CATEGORIES = [
  'IDENTITY',
  'CONTACT',
  'FINANCIAL',
  'DOCUMENTS',
  'CREDIT',
  'OTHER',
] as const;
export const BREACH_STATUSES = ['DETECTED', 'CONTAINED', 'CLOSED'] as const;
export type BreachStatus = (typeof BREACH_STATUSES)[number];

/** Hours from detection to the detailed report to the Data Protection Board (DPDP Rules 2025). */
export const BOARD_REPORT_HOURS = 72;

export const RecordDataBreachSchema = z
  .object({
    title: text(5, 200),
    description: text(10, 2000),
    severity: z.enum(BREACH_SEVERITIES),
    dataCategories: z.array(z.enum(BREACH_DATA_CATEGORIES)).min(1).max(6),
    affectedEstimate: z.number().int().min(0).nullable().optional(),
    occurredAt: z.string().datetime().optional(),
    detectedAt: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.occurredAt && v.detectedAt && v.occurredAt > v.detectedAt) {
      ctx.addIssue({ code: 'custom', path: ['occurredAt'], message: 'must not be after detectedAt' });
    }
  });
export type RecordDataBreachInput = z.input<typeof RecordDataBreachSchema>;

/** A change while the breach is handled. Each notice time is set once, when the notice went out; a closed breach cannot change. */
export const UpdateDataBreachSchema = z
  .object({
    status: z.enum(BREACH_STATUSES).optional(),
    severity: z.enum(BREACH_SEVERITIES).optional(),
    affectedEstimate: z.number().int().min(0).nullable().optional(),
    containmentNote: text(3, 1000).optional(),
    boardIntimatedAt: z.string().datetime().optional(),
    boardReportAt: z.string().datetime().optional(),
    principalsNotifiedAt: z.string().datetime().optional(),
    lendersNotifiedAt: z.string().datetime().optional(),
    closureNote: text(10, 1000).optional(),
  })
  .strict();
export type UpdateDataBreachInput = z.input<typeof UpdateDataBreachSchema>;

export const DataBreachSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  severity: z.enum(BREACH_SEVERITIES),
  dataCategories: z.array(z.enum(BREACH_DATA_CATEGORIES)),
  affectedEstimate: z.number().int().nullable(),
  occurredAt: z.string().nullable(),
  detectedAt: z.string(),
  status: z.enum(BREACH_STATUSES),
  containmentNote: z.string().nullable(),
  boardIntimatedAt: z.string().nullable(),
  boardReportAt: z.string().nullable(),
  /** detectedAt + 72 hours. */
  boardReportDueAt: z.string(),
  /** The detailed report is not given and the 72 hours have passed. */
  boardReportOverdue: z.boolean(),
  principalsNotifiedAt: z.string().nullable(),
  lendersNotifiedAt: z.string().nullable(),
  closureNote: z.string().nullable(),
  closedAt: z.string().nullable(),
  version: z.number().int(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type DataBreach = z.infer<typeof DataBreachSchema>;

export const DataBreachQuerySchema = z
  .object({
    status: z.enum(BREACH_STATUSES).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/** detectedAt + 72 hours, and whether that has passed without the report. One rule for the API and the web. */
export function boardReportDeadline(
  detectedAt: Date,
  boardReportAt: Date | null,
  now: Date,
): { dueAt: Date; overdue: boolean } {
  const dueAt = new Date(detectedAt.getTime() + BOARD_REPORT_HOURS * 3_600_000);
  return { dueAt, overdue: !boardReportAt && now.getTime() > dueAt.getTime() };
}

/** What still has to happen before a breach can be closed, in order. Empty: it may be closed. */
export function breachClosureGaps(b: {
  boardIntimatedAt: string | null;
  boardReportAt: string | null;
  principalsNotifiedAt: string | null;
  affectedEstimate: number | null;
}): ('BOARD_INTIMATION' | 'BOARD_REPORT' | 'PRINCIPALS_NOTICE')[] {
  const gaps: ('BOARD_INTIMATION' | 'BOARD_REPORT' | 'PRINCIPALS_NOTICE')[] = [];
  if (!b.boardIntimatedAt) gaps.push('BOARD_INTIMATION');
  if (!b.boardReportAt) gaps.push('BOARD_REPORT');
  if (!b.principalsNotifiedAt && b.affectedEstimate !== 0) gaps.push('PRINCIPALS_NOTICE');
  return gaps;
}
