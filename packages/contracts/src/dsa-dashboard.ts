// packages/contracts/src/dsa-dashboard.ts — owner: Dipanshu (MOD-RPT; task P2-05 DSA dashboards).
// The three morning figures for the owner and the branch manager: funnel and conversion by lender, commission earned against
// commission received, and turnaround time in working days. Plus the default bank calendar the turnaround counts with when a tenant
// has none, which provision-tenant also seeds for a new tenant (owner decision, 28 Nov 2026: the bank week, Monday to Saturday with
// the 2nd and 4th Saturdays off, and the national holidays).
import { z } from 'zod';
import { MoneySchema } from './money';

/** A calendar month, YYYY-MM. The dashboards are monthly: "this month against last month". */
export const DSA_DASHBOARD_PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The scope of a figure. With no branchId the caller's whole scope (the organisation for an owner, their branches for a branch
 * manager); a branchId narrows to one branch; a userId narrows to one RM. Tenant ids are never accepted.
 */
export const DsaDashboardQuerySchema = z
  .object({
    period: z.string().regex(DSA_DASHBOARD_PERIOD_REGEX, 'period must be YYYY-MM').optional(),
    branchId: z.string().min(1).max(80).optional(),
    userId: z.string().min(1).max(80).optional(),
  })
  .strict();
export type DsaDashboardQuery = z.infer<typeof DsaDashboardQuerySchema>;

export const DsaDrilldownQuerySchema = DsaDashboardQuerySchema.extend({
  cursor: z.string().min(1).max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();
export type DsaDrilldownQuery = z.infer<typeof DsaDrilldownQuerySchema>;

export const DsaScopeLevelEnum = z.enum(['ORGANISATION', 'BRANCH', 'USER']);
export type DsaScopeLevel = z.infer<typeof DsaScopeLevelEnum>;

export const DsaScopeSchema = z.object({
  level: DsaScopeLevelEnum,
  branchId: z.string().nullable(),
  userId: z.string().nullable(),
});
export type DsaScope = z.infer<typeof DsaScopeSchema>;

const Count = z.number().int().min(0);
/** A percentage with two decimals, or null when the denominator is zero. */
const Pct = z.number().min(0).nullable();

export const FunnelCountsSchema = z.object({ logins: Count, sanctioned: Count, disbursed: Count });
export type FunnelCounts = z.infer<typeof FunnelCountsSchema>;

export const LenderFunnelRowSchema = z.object({
  lenderId: z.string(),
  lenderName: z.string(),
  current: FunnelCountsSchema,
  previous: FunnelCountsSchema,
  /** sanctioned ÷ logins in the period, as a percentage. */
  loginToSanctionPct: Pct,
  /** disbursed ÷ sanctioned in the period, as a percentage. */
  sanctionToDisbursalPct: Pct,
});
export type LenderFunnelRow = z.infer<typeof LenderFunnelRowSchema>;

export const LenderFunnelDtoSchema = z.object({
  report: z.literal('LENDER_FUNNEL'),
  period: z.string(),
  previousPeriod: z.string(),
  scope: DsaScopeSchema,
  asOf: z.string().datetime(),
  /** Leads are not tied to a lender until a lender case exists, so they are counted once for the scope. */
  totals: z.object({
    current: FunnelCountsSchema.extend({ leads: Count }),
    previous: FunnelCountsSchema.extend({ leads: Count }),
  }),
  lenders: z.array(LenderFunnelRowSchema),
});
export type LenderFunnelDto = z.infer<typeof LenderFunnelDtoSchema>;

export const CommissionFiguresSchema = z.object({
  earned: MoneySchema,
  received: MoneySchema,
  /** earned − received when positive, else 0.00. */
  shortfall: MoneySchema,
  /** received − earned when positive, else 0.00. */
  excess: MoneySchema,
});
export type CommissionFigures = z.infer<typeof CommissionFiguresSchema>;

export const CommissionGapDtoSchema = z.object({
  report: z.literal('COMMISSION_GAP'),
  period: z.string(),
  scope: DsaScopeSchema,
  asOf: z.string().datetime(),
  totals: CommissionFiguresSchema,
  /**
   * Organisation level only: statement money not yet matched to a commission calculation, so not attributable to a branch or RM.
   * Included in totals.received; null at branch and RM level, where received counts matched money only.
   */
  unmatchedReceived: MoneySchema.nullable(),
  lenders: z.array(CommissionFiguresSchema.extend({ lenderId: z.string(), lenderName: z.string() })),
  /** The six months ending at period, oldest first. */
  months: z.array(z.object({ period: z.string(), earned: MoneySchema, received: MoneySchema })),
});
export type CommissionGapDto = z.infer<typeof CommissionGapDtoSchema>;

export const TurnaroundStageEnum = z.enum(['LEAD_TO_LOGIN', 'LOGIN_TO_SANCTION', 'SANCTION_TO_DISBURSAL']);
export type TurnaroundStage = z.infer<typeof TurnaroundStageEnum>;

const TatFigures = z.object({
  /** Lender cases whose stage ended in the period. */
  count: Count,
  /** Average working days, one decimal; null when count is 0. */
  averageWorkingDays: z.number().min(0).nullable(),
});

export const TurnaroundDtoSchema = z.object({
  report: z.literal('TURNAROUND'),
  period: z.string(),
  scope: DsaScopeSchema,
  asOf: z.string().datetime(),
  calendar: z.object({ source: z.enum(['TENANT', 'DEFAULT']), name: z.string(), timezone: z.string() }),
  stages: z.array(
    TatFigures.extend({
      stage: TurnaroundStageEnum,
      lenders: z.array(TatFigures.extend({ lenderId: z.string(), lenderName: z.string() })),
    }),
  ),
});
export type TurnaroundDto = z.infer<typeof TurnaroundDtoSchema>;

/**
 * One branch (under the organisation) or one RM (under a branch), with the headline figure of each card. The last page can end
 * with one UNASSIGNED row (id "UNASSIGNED"): what the parent holds that no listed child does, such as a lead with no owner or a
 * file owned by staff of another branch. It is sent only when it is not all zeros, so the rows always add up to the parent.
 */
export const DSA_DRILLDOWN_UNASSIGNED_ID = 'UNASSIGNED';
export const DsaDrilldownRowSchema = z.object({
  level: z.enum(['BRANCH', 'USER', 'UNASSIGNED']),
  id: z.string(),
  name: z.string(),
  leads: Count,
  logins: Count,
  sanctioned: Count,
  disbursed: Count,
  earned: MoneySchema,
  received: MoneySchema,
  loginToSanctionAverageWorkingDays: z.number().min(0).nullable(),
});
export type DsaDrilldownRow = z.infer<typeof DsaDrilldownRowSchema>;

export const DsaDrilldownListSchema = z.object({
  data: z.array(DsaDrilldownRowSchema),
  meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
});
export type DsaDrilldownList = z.infer<typeof DsaDrilldownListSchema>;

// --- Working days -----------------------------------------------------------------------------------------------------------------

export const CALENDAR_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type CalendarDay = (typeof CALENDAR_DAYS)[number];
export type WeeklyHours = Partial<Record<CalendarDay, { start: string; end: string }[]>>;

export interface WorkingCalendar {
  /** isoDate is a local calendar date, YYYY-MM-DD. */
  isWorkingDay(isoDate: string): boolean;
}

/** The default bank week: Monday to Saturday, 10:00–17:00 (the 2nd and 4th Saturdays are holidays, listed by defaultBankHolidays). */
export const DEFAULT_BANK_WEEKLY_HOURS: WeeklyHours = {
  MON: [{ start: '10:00', end: '17:00' }],
  TUE: [{ start: '10:00', end: '17:00' }],
  WED: [{ start: '10:00', end: '17:00' }],
  THU: [{ start: '10:00', end: '17:00' }],
  FRI: [{ start: '10:00', end: '17:00' }],
  SAT: [{ start: '10:00', end: '17:00' }],
  SUN: [],
};
export const DEFAULT_BANK_CALENDAR_NAME = 'Bank week (default)';

const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Day of the week of a calendar date (0 = Sunday), with no time zone involved. */
function weekday(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Easter Sunday (Gregorian, the anonymous algorithm), so Good Friday needs no yearly list. */
function easter(year: number): { m: number; d: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const mm = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * mm + 114) / 31);
  const day = ((h + l - 7 * mm + 114) % 31) + 1;
  return { m: month, d: day };
}

/**
 * The default holidays of one year, sorted: the 2nd and 4th Saturdays of every month (RBI: banks are closed on them), the national
 * holidays with a fixed date (26 January, 15 August, 2 October, 25 December) and Good Friday. Festivals whose date moves with the
 * lunar calendar (Holi, Eid, Diwali and others) and state holidays are not included: the tenant administrator adds them on the
 * Calendars screen.
 */
export function defaultBankHolidays(year: number): string[] {
  const out = new Set<string>();
  for (let m = 1; m <= 12; m++) {
    let saturday = 0;
    for (let d = 1; d <= 31; d++) {
      const date = new Date(Date.UTC(year, m - 1, d));
      if (date.getUTCMonth() !== m - 1) break;
      if (date.getUTCDay() === 6) {
        saturday++;
        if (saturday === 2 || saturday === 4) out.add(iso(year, m, d));
      }
    }
  }
  for (const [m, d] of [
    [1, 26],
    [8, 15],
    [10, 2],
    [12, 25],
  ] as const) {
    out.add(iso(year, m, d));
  }
  const e = easter(year);
  const gf = new Date(Date.UTC(year, e.m - 1, e.d - 2));
  out.add(iso(gf.getUTCFullYear(), gf.getUTCMonth() + 1, gf.getUTCDate()));
  return [...out].sort();
}

const DAY_KEYS: CalendarDay[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

/** A tenant's business_calendar row: a day works when its weekly hours are not empty and it is not listed as a holiday. */
export function calendarFromHours(weeklyHours: WeeklyHours, holidays: readonly string[]): WorkingCalendar {
  const off = new Set(holidays);
  return {
    isWorkingDay: (d) => !off.has(d) && (weeklyHours[DAY_KEYS[weekday(d)]!]?.length ?? 0) > 0,
  };
}

/** The default bank calendar for any year (no stored list, so it never runs out). */
export const DEFAULT_BANK_CALENDAR: WorkingCalendar = (() => {
  const byYear = new Map<number, Set<string>>();
  const holidaysOf = (y: number) => {
    let s = byYear.get(y);
    if (!s) byYear.set(y, (s = new Set(defaultBankHolidays(y))));
    return s;
  };
  return {
    isWorkingDay: (d) => weekday(d) !== 0 && !holidaysOf(Number(d.slice(0, 4))).has(d),
  };
})();

/** The day after a calendar date. */
export function nextIsoDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const n = new Date(Date.UTC(y, m - 1, d + 1));
  return iso(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate());
}

/**
 * Working days from one local date to a later one: the working days after `from`, up to and including `to`. The same day is 0, the
 * next working day is 1, and a weekend or holiday in between does not count. A `to` before `from` is 0.
 */
export function workingDaysBetween(from: string, to: string, cal: WorkingCalendar): number {
  let n = 0;
  for (let d = nextIsoDate(from), guard = 0; d <= to && guard < 3700; d = nextIsoDate(d), guard++) {
    if (cal.isWorkingDay(d)) n++;
  }
  return n;
}
