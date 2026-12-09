// Staff incentives (task F-04; owner Devyani, built by Bhushan 2026-12-08; migration 0180). A monthly variable share for field RMs and
// telecallers, paid against the APPROVED monthly target of each user (M-028). A plan names a role and a metric and pays by slab of
// achievement; a month's run works out one line per plan and user, a second person approves it, and the payroll file is a CSV of it.
// Shared by the API and the web app.
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

/** The target metrics an incentive can be paid on (the metric codes of `target`, M-028). */
export const INCENTIVE_METRIC_CODES = ['DISBURSEMENT_AMOUNT', 'SANCTION_COUNT', 'LEAD_COUNT'] as const;
export const IncentiveMetricCodeSchema = z.enum(INCENTIVE_METRIC_CODES);
export type IncentiveMetricCode = z.infer<typeof IncentiveMetricCodeSchema>;

export const INCENTIVE_RUN_STATUSES = ['DRAFT', 'APPROVED', 'CANCELLED'] as const;
export const INCENTIVE_LINE_OUTCOMES = ['EARNED', 'CAPPED', 'BELOW_SLAB', 'NO_TARGET'] as const;
export const INCENTIVE_MAX_SLABS = 10;

const noIdentifiers = (s: string) => !freeTextNoS3(s);
const NO_IDENTIFIERS = 'must not contain identity or account numbers';

/** A month as YYYY-MM. */
export const IncentiveMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be a month as YYYY-MM');
/** Rupees with exactly two decimals, as the money amounts are (Contracts §5). */
const RupeesSchema = z.string().regex(/^\d{1,12}\.\d{2}$/, 'must be an amount in rupees with two decimals');
/** A signed adjustment in rupees with two decimals. */
const SignedRupeesSchema = z
  .string()
  .regex(/^-?\d{1,12}\.\d{2}$/, 'must be an amount in rupees with two decimals');

/**
 * One slab: from `minAchievementPct` per cent of the target, the user earns a fixed amount, or (disbursement only) `rateBps` basis points of
 * the amount disbursed. Exactly one of the two.
 */
export const IncentiveSlabSchema = z
  .object({
    minAchievementPct: z.number().int().min(1).max(1000),
    fixedAmount: RupeesSchema.optional(),
    rateBps: z.number().int().min(1).max(10000).optional(),
  })
  .strict()
  .refine((s) => (s.fixedAmount === undefined) !== (s.rateBps === undefined), {
    message: 'A slab pays either a fixed amount or a rate, not both',
  });
export type IncentiveSlab = z.infer<typeof IncentiveSlabSchema>;

/** 1 to 10 slabs, each needing more achievement than the one before. The database checks the same (staff_incentive_slabs_ok). */
export const IncentiveSlabsSchema = z
  .array(IncentiveSlabSchema)
  .min(1)
  .max(INCENTIVE_MAX_SLABS)
  .refine(
    (slabs) => slabs.every((s, i) => i === 0 || s.minAchievementPct > slabs[i - 1]!.minAchievementPct),
    {
      message: 'Each slab must need a higher achievement than the one before',
    },
  );

const rateNeedsDisbursement = (v: { metricCode?: IncentiveMetricCode; slabs?: IncentiveSlab[] }) =>
  !v.slabs || v.metricCode === 'DISBURSEMENT_AMOUNT' || v.slabs.every((s) => s.rateBps === undefined);
const RATE_ISSUE = {
  message: 'A rate is paid on the amount disbursed, so only a DISBURSEMENT_AMOUNT plan can use one',
  path: ['slabs'],
};

/** POST /v1/staff-incentives/plans (incentive.manage; Idempotency-Key). */
export const CreateIncentivePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(80).refine(noIdentifiers, NO_IDENTIFIERS),
    roleCode: z.string().regex(/^ROLE-[A-Z][A-Z-]{1,40}$/, 'must be a role code such as ROLE-RM'),
    metricCode: IncentiveMetricCodeSchema,
    slabs: IncentiveSlabsSchema,
    capAmount: RupeesSchema.nullable().optional(),
    effectiveFrom: IncentiveMonthSchema,
    effectiveTo: IncentiveMonthSchema.nullable().optional(),
  })
  .strict()
  .refine(rateNeedsDisbursement, RATE_ISSUE)
  .refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, {
    message: 'The last month cannot be before the first',
    path: ['effectiveTo'],
  });
export type CreateIncentivePlanInput = z.infer<typeof CreateIncentivePlanSchema>;

/** PUT /v1/staff-incentives/plans/{id} (incentive.manage; If-Match). The role and the metric do not change: retire the plan and make another. */
export const UpdateIncentivePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(80).refine(noIdentifiers, NO_IDENTIFIERS).optional(),
    slabs: IncentiveSlabsSchema.optional(),
    capAmount: RupeesSchema.nullable().optional(),
    effectiveTo: IncentiveMonthSchema.nullable().optional(),
    status: z.enum(['ACTIVE', 'RETIRED']).optional(),
  })
  .strict();
export type UpdateIncentivePlanInput = z.infer<typeof UpdateIncentivePlanSchema>;

export const IncentivePlanSchema = z.object({
  id: z.string(),
  name: z.string(),
  roleCode: z.string(),
  metricCode: IncentiveMetricCodeSchema,
  slabs: z.array(IncentiveSlabSchema),
  capAmount: z.string().nullable(),
  effectiveFrom: z.string(),
  effectiveTo: z.string().nullable(),
  status: z.enum(['ACTIVE', 'RETIRED']),
  createdAt: z.string(),
  updatedAt: z.string(),
  lockVersion: z.number().int(),
});
export type IncentivePlan = z.infer<typeof IncentivePlanSchema>;

/** POST /v1/staff-incentives/runs (incentive.manage; Idempotency-Key): prepare a month that has ended. */
export const CreateIncentiveRunSchema = z.object({ period: IncentiveMonthSchema }).strict();
export type CreateIncentiveRunInput = z.infer<typeof CreateIncentiveRunSchema>;

/** POST /v1/staff-incentives/runs/{id}/cancellation (incentive.manage; If-Match): a draft only. */
export const CancelIncentiveRunSchema = z
  .object({ reason: z.string().trim().min(3).max(300).refine(noIdentifiers, NO_IDENTIFIERS) })
  .strict();
export type CancelIncentiveRunInput = z.infer<typeof CancelIncentiveRunSchema>;

/** PATCH /v1/staff-incentives/lines/{id} (incentive.manage; If-Match): an adjustment on a draft's line, with its reason. 0.00 removes it. */
export const AdjustIncentiveLineSchema = z
  .object({
    adjustmentAmount: SignedRupeesSchema,
    reason: z.string().trim().min(3).max(300).refine(noIdentifiers, NO_IDENTIFIERS).nullable().optional(),
  })
  .strict()
  .refine((v) => /^-?0+\.00$/.test(v.adjustmentAmount) || !!v.reason, {
    message: 'An adjustment needs a reason',
    path: ['reason'],
  });
export type AdjustIncentiveLineInput = z.infer<typeof AdjustIncentiveLineSchema>;

export const IncentiveLineSchema = z.object({
  id: z.string(),
  runId: z.string(),
  planId: z.string(),
  planName: z.string(),
  userId: z.string(),
  userDisplayName: z.string(),
  branchId: z.string().nullable(),
  metricCode: IncentiveMetricCodeSchema,
  /** Rupees for DISBURSEMENT_AMOUNT, a count otherwise; null when the user had no approved target for the month. */
  targetValue: z.string().nullable(),
  actualValue: z.string(),
  /** Achievement in per cent with two decimals, as a string ("104.50"); null without a target. */
  achievementPct: z.string().nullable(),
  slab: IncentiveSlabSchema.nullable(),
  outcome: z.enum(INCENTIVE_LINE_OUTCOMES),
  calculatedAmount: z.string(),
  adjustmentAmount: z.string(),
  adjustmentReason: z.string().nullable(),
  finalAmount: z.string(),
  lockVersion: z.number().int(),
});
export type IncentiveLine = z.infer<typeof IncentiveLineSchema>;

export const IncentiveRunSchema = z.object({
  id: z.string(),
  period: z.string(),
  status: z.enum(INCENTIVE_RUN_STATUSES),
  lineCount: z.number().int(),
  totalAmount: z.string(),
  preparedBy: z.string(),
  preparedAt: z.string(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  exportedAt: z.string().nullable(),
  lockVersion: z.number().int(),
});
export type IncentiveRun = z.infer<typeof IncentiveRunSchema>;

/** GET /v1/staff-incentives/runs/{id}: the run and the lines the reader may see (all of them tenant-wide, else their branches or their own). */
export const IncentiveRunDetailSchema = IncentiveRunSchema.extend({ lines: z.array(IncentiveLineSchema) });
export type IncentiveRunDetail = z.infer<typeof IncentiveRunDetailSchema>;

export const ListIncentiveRunsQuerySchema = z
  .object({
    status: z.enum(INCENTIVE_RUN_STATUSES).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type ListIncentiveRunsQuery = z.infer<typeof ListIncentiveRunsQuerySchema>;

export const ListIncentivePlansQuerySchema = z
  .object({ status: z.enum(['ACTIVE', 'RETIRED']).optional() })
  .strict();

/** GET /v1/staff-incentives/me: the signed-in user's own lines of approved months, newest first. */
export const MyIncentivesQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(36).default(12) })
  .strict();
export const MyIncentiveItemSchema = z.object({
  period: z.string(),
  planName: z.string(),
  metricCode: IncentiveMetricCodeSchema,
  targetValue: z.string().nullable(),
  actualValue: z.string(),
  achievementPct: z.string().nullable(),
  outcome: z.enum(INCENTIVE_LINE_OUTCOMES),
  finalAmount: z.string(),
});
export type MyIncentiveItem = z.infer<typeof MyIncentiveItemSchema>;

/** The columns of the payroll file, in order. The payroll format is still an owner decision; this is the generic layout. */
export const INCENTIVE_PAYROLL_COLUMNS = [
  'period',
  'user_id',
  'employee_name',
  'branch_id',
  'plan',
  'metric',
  'target',
  'actual',
  'achievement_pct',
  'calculated_amount',
  'adjustment_amount',
  'adjustment_reason',
  'final_amount',
] as const;
