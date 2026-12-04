// packages/contracts/src/mis-reports.ts — P4-05 standard MIS extracts (owner: Bhushan, guest work in MOD-RPT; added 2026-12-04, additive,
// Contracts section 15). Five named extracts for owners, lenders and auditors, streamed as CSV from GET /v1/reports/{code}/extract and
// delivered by a report schedule. Mobile and email are always masked; every extract is audited with the filter used.
import { z } from 'zod';

export const MIS_REPORT_CODES = [
  'RPT_MIS_RAW',
  'RPT_WIP',
  'RPT_SUD',
  'RPT_GO_NO_GO',
  'RPT_REJECT_REASONS',
] as const;
export type MisReportCode = (typeof MIS_REPORT_CODES)[number];

export const isMisReportCode = (code: string): code is MisReportCode =>
  (MIS_REPORT_CODES as readonly string[]).includes(code);

/** The filters an extract understands. PERIOD is `from`/`to` (IST calendar dates, both inclusive). */
export const MIS_FILTER_KEYS = ['PERIOD', 'LENDER', 'BRANCH'] as const;
export type MisFilterKey = (typeof MIS_FILTER_KEYS)[number];

export interface MisReportDefinitionInfo {
  code: MisReportCode;
  title: string;
  description: string;
  filters: MisFilterKey[];
  /** What the period filter is applied to, in words, for the screen. */
  periodBasis: string;
}

export const MIS_REPORTS: Record<MisReportCode, MisReportDefinitionInfo> = {
  RPT_MIS_RAW: {
    code: 'RPT_MIS_RAW',
    title: 'Raw-data MIS',
    description:
      'One row per application stage: the stage, when it started and ended, who moved the application into it and the days spent there.',
    filters: ['PERIOD', 'LENDER', 'BRANCH'],
    periodBasis: 'Stage start date',
  },
  RPT_WIP: {
    code: 'RPT_WIP',
    title: 'Work-in-progress tracker',
    description:
      'Every open application (not disbursed, closed, rejected, withdrawn or cancelled) with its current stage, age in stage, owners and latest lender case.',
    filters: ['PERIOD', 'LENDER', 'BRANCH'],
    periodBasis: 'Application created date',
  },
  RPT_SUD: {
    code: 'RPT_SUD',
    title: 'Sanctioned but undisbursed',
    description:
      'Active sanctions with an amount still to disburse: sanctioned, disbursed and pending amounts, days since sanction and days to expiry.',
    filters: ['PERIOD', 'LENDER', 'BRANCH'],
    periodBasis: 'Sanction date',
  },
  RPT_GO_NO_GO: {
    code: 'RPT_GO_NO_GO',
    title: 'Go / No-Go',
    description:
      'One row per lead with the qualification decision (GO, NO_GO or PENDING), the reason picked and whether it converted to an application.',
    filters: ['PERIOD', 'BRANCH'],
    periodBasis: 'Lead created date',
  },
  RPT_REJECT_REASONS: {
    code: 'RPT_REJECT_REASONS',
    title: 'Reject-reason analysis',
    description:
      'Lender rejections counted by lender and reason, with each reason’s share of that lender’s rejections and the amount requested.',
    filters: ['PERIOD', 'LENDER', 'BRANCH'],
    periodBasis: 'Rejection date',
  },
};

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Must be a real date');

const resourceId = z
  .string()
  .min(3)
  .max(80)
  .regex(/^[A-Za-z0-9_-]+$/, 'Must be an id');

/** Longest period one extract may cover: a little over a year keeps a single download bounded. */
export const MIS_MAX_PERIOD_DAYS = 400;

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

const filterShape = {
  from: isoDate.optional(),
  to: isoDate.optional(),
  lenderId: resourceId.optional(),
  branchId: resourceId.optional(),
};

const periodChecks = <T extends { from?: string; to?: string }>(v: T, ctx: z.RefinementCtx) => {
  if (v.from && v.to) {
    if (v.from > v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be on or after from' });
    else if (dayNumber(v.to) - dayNumber(v.from) + 1 > MIS_MAX_PERIOD_DAYS)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `A period may cover at most ${MIS_MAX_PERIOD_DAYS} days`,
      });
  }
};

/** The filter fields as a plain object (for documentation); requests are validated with MisExtractQuerySchema. */
export const MisExtractFilterObjectSchema = z.object(filterShape).strict();

/** Query string of GET /v1/reports/{code}/extract. A filter the report does not take is refused (422). */
export const MisExtractQuerySchema = MisExtractFilterObjectSchema.superRefine(periodChecks);
export type MisExtractQuery = z.infer<typeof MisExtractQuerySchema>;

/**
 * The `filters` of a schedule for an MIS report. Without from/to, each run covers the period just ended (yesterday, the previous
 * Monday-to-Sunday week, or the previous month); WIP and SUD are snapshots and need no period.
 */
export const MisScheduleFiltersSchema = z.object(filterShape).strict().superRefine(periodChecks);
export type MisScheduleFilters = z.infer<typeof MisScheduleFiltersSchema>;

/** The largest CSV a scheduled email carries as an attachment; a bigger one is sent as a note to download it from the CRM. */
export const MIS_EMAIL_ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
