// apps/api/src/modules/reporting/dsa-dashboards.ts — owner: Dipanshu (MOD-RPT; task P2-05 DSA dashboards).
// The three morning figures for the owner and the branch manager, read-only:
//   API-RPT-DSA-001 GET /v1/reporting/lender-funnel   leads → logins → sanctioned → disbursed by lender, this month against last
//   API-RPT-DSA-002 GET /v1/reporting/commission-gap  commission earned against received, per lender and over six months
//   API-RPT-DSA-003 GET /v1/reporting/turnaround      working days per stage (lead → login → sanction → disbursal), per lender
//   API-RPT-DSA-004 GET /v1/reporting/drilldown       the next level down (organisation → branches → RMs), paginated; the last
//                                                     page ends with an UNASSIGNED row when the parent holds figures no listed
//                                                     child does (no owner, another branch's staff, no branch), so rows add up
// Permission: report.read (or report.manage / config.manage, as for every report). Scope comes from those grants: TENANT sees the
// organisation, BRANCH only its branches, OWN only the caller's own figures. A branch or user outside the caller's scope, or in
// another tenant, is 404 (Contracts §6). Every query runs in the caller's tenant transaction under row-level security.
//
// Definitions (a period is a calendar month in Asia/Kolkata):
//   leads      leads created in the month (merged duplicates excluded), by the lead's branch and owner
//   logins     lender cases submitted in the month (submitted_at)
//   sanctioned lender cases that first reached SANCTIONED in the month (lender_case_status_history)
//   disbursed  lender cases that first reached PARTIALLY_DISBURSED or DISBURSED in the month
//   earned     EARNED commission calculations (not reversed or superseded) whose event date is in the month
//   received   organisation level: every lender statement line paid in the month; branch and RM level: the money of ACTIVE
//              reconciliation matches (a statement line carries no branch until it is matched to a calculation)
//   turnaround working days from the start of a stage to its end, for stages that ended in the month, counted with the tenant's
//              business calendar, or the default bank calendar when the tenant has none
// Lender cases, commission and statement money are attributed by their application's branch and sales owner.
import {
  AppError,
  DEFAULT_BANK_CALENDAR,
  DEFAULT_BANK_CALENDAR_NAME,
  DSA_DRILLDOWN_UNASSIGNED_ID,
  DsaDashboardQuerySchema,
  DsaDrilldownQuerySchema,
  calendarFromHours,
  workingDaysBetween,
  type CommissionFigures,
  type CommissionGapDto,
  type DsaDashboardQuery,
  type DsaDrilldownList,
  type DsaDrilldownRow,
  type DsaScope,
  type FunnelCounts,
  type LenderFunnelDto,
  type Money,
  type RequestContext,
  type TurnaroundDto,
  type TurnaroundStage,
  type Tx,
  type WeeklyHours,
  type WorkingCalendar,
} from '@dsa/contracts';
import type { Request, Router } from 'express';
import { sql, type RawBuilder } from 'kysely';
import { ZodError } from 'zod';
import { decodeCursor, encodeCursor, requireCtx } from '../../http/request';
import type { ApiDeps } from '../types';

const REPORT_CODES = new Set(['report.read', 'report.manage', 'config.manage']);
const PERIOD_TZ_OFFSET = '+05:30'; // Asia/Kolkata has no daylight saving
const SANCTIONED = ['SANCTIONED'];
const DISBURSED = ['PARTIALLY_DISBURSED', 'DISBURSED'];

// --- Scope -----------------------------------------------------------------------------------------------------------------------

/** What the caller may see: branchIds null = every branch; userId null = every user. */
export interface CallerReach {
  tenantWide: boolean;
  branchIds: string[] | null;
  ownUserId: string | null;
}

/** The caller's reach from their report grants only (another permission's wider scope does not widen a report). */
export function callerReach(ctx: RequestContext): CallerReach {
  const grants = ctx.principal.grants.filter((g) => REPORT_CODES.has(g.code));
  if (grants.length === 0) throw AppError.of('FORBIDDEN', 'Reading the dashboards needs report.read.');
  if (grants.some((g) => g.scope === 'TENANT')) return { tenantWide: true, branchIds: null, ownUserId: null };
  const branches = new Set<string>();
  for (const g of grants) {
    if (g.scope !== 'BRANCH') continue;
    for (const b of g.branchIds) branches.add(b);
    if (g.branchIds.length === 0 && ctx.principal.primaryBranchId)
      branches.add(ctx.principal.primaryBranchId);
  }
  if (branches.size > 0) return { tenantWide: false, branchIds: [...branches].sort(), ownUserId: null };
  return { tenantWide: false, branchIds: null, ownUserId: ctx.principal.id };
}

/** The filter every query applies. branchIds null = no branch filter; userId null = no user filter. */
export interface Filter {
  branchIds: string[] | null;
  userId: string | null;
  scope: DsaScope;
}

const notFound = (what: string) => AppError.of('NOT_FOUND', `${what} not found.`);

/** Narrows the caller's reach by the requested branch and user. Out of reach or unknown is 404. */
export async function resolveFilter(
  tx: Tx,
  reach: CallerReach,
  q: { branchId?: string; userId?: string },
): Promise<Filter> {
  let branchIds = reach.branchIds;
  if (q.branchId) {
    if (branchIds && !branchIds.includes(q.branchId)) throw notFound('Branch');
    const b = await sql<{ id: string }>`select id from branch where id = ${q.branchId}`.execute(tx);
    if (b.rows.length === 0) throw notFound('Branch');
    branchIds = [q.branchId];
  }
  let userId = reach.ownUserId;
  if (q.userId) {
    if (reach.ownUserId && q.userId !== reach.ownUserId) throw notFound('User');
    const u = await sql<{ id: string; primary_branch_id: string | null }>`
      select id, primary_branch_id from app_user where id = ${q.userId}`.execute(tx);
    const row = u.rows[0];
    if (!row) throw notFound('User');
    // A branch manager reaches the RMs of their branches only.
    if (reach.branchIds && !(row.primary_branch_id && reach.branchIds.includes(row.primary_branch_id))) {
      throw notFound('User');
    }
    userId = q.userId;
  }
  const level = userId ? 'USER' : branchIds ? 'BRANCH' : 'ORGANISATION';
  return {
    branchIds,
    userId,
    scope: { level, branchId: branchIds?.length === 1 ? branchIds[0]! : null, userId },
  };
}

// --- Periods ---------------------------------------------------------------------------------------------------------------------

export interface Period {
  period: string;
  /** First day of the month, and first day of the next month (exclusive), as dates. */
  startDate: string;
  endDate: string;
  /** The same bounds as instants in Asia/Kolkata. */
  start: Date;
  end: Date;
}

export function shiftMonth(period: string, by: number): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + by;
  return `${String(Math.floor(t / 12)).padStart(4, '0')}-${String((t % 12) + 1).padStart(2, '0')}`;
}

export function periodOf(period: string): Period {
  const next = shiftMonth(period, 1);
  return {
    period,
    startDate: `${period}-01`,
    endDate: `${next}-01`,
    start: new Date(`${period}-01T00:00:00${PERIOD_TZ_OFFSET}`),
    end: new Date(`${next}-01T00:00:00${PERIOD_TZ_OFFSET}`),
  };
}

/** The month containing `now` in Asia/Kolkata. */
export function currentPeriod(now: Date): string {
  return localDate(now, 'Asia/Kolkata').slice(0, 7);
}

export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

// --- Money -----------------------------------------------------------------------------------------------------------------------

/** '-12.5' → -1250n. Sums from numeric(18,2) columns; signed, since a statement line can carry a clawback. */
export function toPaise(s: string | null | undefined): bigint {
  if (!s) return 0n;
  const neg = s.startsWith('-');
  const [w, f = ''] = (neg ? s.slice(1) : s).split('.');
  const v = BigInt(w || '0') * 100n + BigInt((f + '00').slice(0, 2));
  return neg ? -v : v;
}

/** A non-negative Money; a negative total (more clawed back than paid) shows as 0.00. */
export function inr(paise: bigint): Money {
  const p = paise < 0n ? 0n : paise;
  return { amount: `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`, currency: 'INR' };
}

export function commissionFigures(earned: bigint, received: bigint): CommissionFigures {
  return {
    earned: inr(earned),
    received: inr(received),
    shortfall: inr(earned - received),
    excess: inr(received - earned),
  };
}

export const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 10000) / 100 : null);
export const avg1 = (xs: number[]) =>
  xs.length > 0 ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;

// --- Queries ---------------------------------------------------------------------------------------------------------------------

/** How a query groups its rows besides the lender: not at all, by branch, or by user (for the drill-down). */
export type Dim = 'none' | 'branch' | 'user';

function where(f: Filter, branchCol: string, userCol: string): RawBuilder<unknown> {
  const b = f.branchIds;
  return sql`(${b}::text[] is null or ${sql.ref(branchCol)} = any(${b}::text[]))
         and (${f.userId}::text is null or ${sql.ref(userCol)} = ${f.userId}::text)`;
}

function dimKey(dim: Dim, branchCol: string, userCol: string): RawBuilder<unknown> {
  return dim === 'branch' ? sql.ref(branchCol) : dim === 'user' ? sql.ref(userCol) : sql`''`;
}

type KeyCount = { k: string | null; n: number };
type KeyLenderCount = KeyCount & { lender_id: string };

export async function countLeads(tx: Tx, f: Filter, p: Period, dim: Dim): Promise<KeyCount[]> {
  const r = await sql<KeyCount>`
    select ${dimKey(dim, 'l.branch_id', 'l.owner_user_id')} as k, count(*)::int as n
      from lead l
     where l.created_at >= ${p.start} and l.created_at < ${p.end} and l.state <> 'MERGED'
       and ${where(f, 'l.branch_id', 'l.owner_user_id')}
     group by 1`.execute(tx);
  return r.rows;
}

export async function countLogins(tx: Tx, f: Filter, p: Period, dim: Dim): Promise<KeyLenderCount[]> {
  const r = await sql<KeyLenderCount>`
    select ${dimKey(dim, 'a.branch_id', 'a.sales_owner_id')} as k, lc.lender_id, count(*)::int as n
      from lender_case lc
      join loan_application a on a.id = lc.application_id
     where lc.submitted_at >= ${p.start} and lc.submitted_at < ${p.end}
       and ${where(f, 'a.branch_id', 'a.sales_owner_id')}
     group by 1, 2`.execute(tx);
  return r.rows;
}

/** Lender cases that first reached one of `statuses` in the period. */
export async function countFirstReached(
  tx: Tx,
  f: Filter,
  p: Period,
  statuses: string[],
  dim: Dim,
): Promise<KeyLenderCount[]> {
  const r = await sql<KeyLenderCount>`
    with h as (
      select lender_case_id, min(occurred_at) as at
        from lender_case_status_history
       where to_status = any(${statuses}::text[])
       group by lender_case_id)
    select ${dimKey(dim, 'a.branch_id', 'a.sales_owner_id')} as k, lc.lender_id, count(*)::int as n
      from h
      join lender_case lc on lc.id = h.lender_case_id
      join loan_application a on a.id = lc.application_id
     where h.at >= ${p.start} and h.at < ${p.end}
       and ${where(f, 'a.branch_id', 'a.sales_owner_id')}
     group by 1, 2`.execute(tx);
  return r.rows;
}

type StagePair = { k: string | null; lender_id: string; started: Date; ended: Date };

/** One row per lender case whose stage ended in the period, with when it started and ended. */
export async function stagePairs(
  tx: Tx,
  f: Filter,
  p: Period,
  stage: TurnaroundStage,
  dim: Dim,
): Promise<StagePair[]> {
  const k = dimKey(dim, 'a.branch_id', 'a.sales_owner_id');
  const w = where(f, 'a.branch_id', 'a.sales_owner_id');
  const firstAt = (statuses: string[]) => sql`(select min(h.occurred_at) from lender_case_status_history h
                                               where h.lender_case_id = lc.id and h.to_status = any(${statuses}::text[]))`;
  const q =
    stage === 'LEAD_TO_LOGIN'
      ? sql<StagePair>`
          select ${k} as k, lc.lender_id, l.created_at as started, lc.submitted_at as ended
            from lender_case lc
            join loan_application a on a.id = lc.application_id
            join lead l on l.id = a.lead_id
           where lc.submitted_at >= ${p.start} and lc.submitted_at < ${p.end} and ${w}`
      : sql<StagePair>`
          select * from (
            select ${k} as k, lc.lender_id,
                   ${stage === 'LOGIN_TO_SANCTION' ? sql`lc.submitted_at` : firstAt(SANCTIONED)} as started,
                   ${stage === 'LOGIN_TO_SANCTION' ? firstAt(SANCTIONED) : firstAt(DISBURSED)} as ended
              from lender_case lc
              join loan_application a on a.id = lc.application_id
             where ${w}) s
           where s.started is not null and s.ended >= ${p.start} and s.ended < ${p.end}`;
  return (await q.execute(tx)).rows;
}

type MoneyRow = { k: string | null; lender_id: string; month: string; amount: string };

/** EARNED commission per lender and month over [from, to). */
export async function earnedCommission(
  tx: Tx,
  f: Filter,
  from: Period,
  to: Period,
  dim: Dim,
): Promise<MoneyRow[]> {
  const r = await sql<MoneyRow>`
    select ${dimKey(dim, 'a.branch_id', 'a.sales_owner_id')} as k, c.lender_id, to_char(c.event_date, 'YYYY-MM') as month,
           sum(c.gross_amount)::text as amount
      from commission_calculation c
      left join loan_application a on a.id = c.application_id
     where c.calc_kind = 'EARNED' and c.status not in ('REVERSED', 'SUPERSEDED')
       and c.event_date >= ${from.startDate}::date and c.event_date < ${to.endDate}::date
       and ${where(f, 'a.branch_id', 'a.sales_owner_id')}
     group by 1, 2, 3`.execute(tx);
  return r.rows;
}

/** Every statement line paid in [from, to), per lender and month (organisation level). */
export async function statementReceived(tx: Tx, from: Period, to: Period): Promise<MoneyRow[]> {
  const r = await sql<MoneyRow>`
    select '' as k, s.lender_id, to_char(l.paid_on, 'YYYY-MM') as month, sum(l.commission_amount)::text as amount
      from lender_statement_line l
      join lender_statement s on s.id = l.statement_id
     where l.paid_on >= ${from.startDate}::date and l.paid_on < ${to.endDate}::date
     group by 1, 2, 3`.execute(tx);
  return r.rows;
}

/** Statement money paid in the period that no ACTIVE match ties to a calculation yet. */
export async function unmatchedReceived(tx: Tx, p: Period): Promise<string | null> {
  const r = await sql<{ amount: string | null }>`
    select sum(l.commission_amount)::text as amount
      from lender_statement_line l
     where l.paid_on >= ${p.startDate}::date and l.paid_on < ${p.endDate}::date
       and not exists (select 1 from reconciliation_match m where m.statement_line_id = l.id and m.status = 'ACTIVE')`.execute(
    tx,
  );
  return r.rows[0]?.amount ?? null;
}

/** Matched statement money paid in [from, to), attributed by the matched calculation's application (branch and RM level). */
export async function matchedReceived(
  tx: Tx,
  f: Filter,
  from: Period,
  to: Period,
  dim: Dim,
): Promise<MoneyRow[]> {
  const r = await sql<MoneyRow>`
    select ${dimKey(dim, 'a.branch_id', 'a.sales_owner_id')} as k, c.lender_id, to_char(l.paid_on, 'YYYY-MM') as month,
           sum(m.matched_amount)::text as amount
      from reconciliation_match m
      join lender_statement_line l on l.id = m.statement_line_id
      join commission_calculation c on c.id = m.calculation_id
      join loan_application a on a.id = c.application_id
     where m.status = 'ACTIVE'
       and l.paid_on >= ${from.startDate}::date and l.paid_on < ${to.endDate}::date
       and ${where(f, 'a.branch_id', 'a.sales_owner_id')}
     group by 1, 2, 3`.execute(tx);
  return r.rows;
}

async function lenderNames(tx: Tx, ids: Iterable<string>): Promise<Map<string, string>> {
  const list = [...new Set(ids)];
  if (list.length === 0) return new Map();
  const r = await sql<{
    id: string;
    name: string;
  }>`select id, name from lender where id = any(${list}::text[])`.execute(tx);
  return new Map(r.rows.map((x) => [x.id, x.name]));
}

export interface TenantCalendar {
  cal: WorkingCalendar;
  source: 'TENANT' | 'DEFAULT';
  name: string;
  timezone: string;
}

/** The tenant's first business calendar, or the default bank calendar when it has none. */
export async function tenantCalendar(tx: Tx): Promise<TenantCalendar> {
  // Holidays as text: a date parsed into a JavaScript Date lands on local midnight and can shift a day.
  const r = await sql<{
    name: string;
    timezone: string;
    weekly_hours: WeeklyHours;
    holidays: string[] | null;
  }>`
    select name, timezone, weekly_hours, holidays::text[] as holidays
      from business_calendar order by created_at, id limit 1`.execute(tx);
  const row = r.rows[0];
  if (!row)
    return {
      cal: DEFAULT_BANK_CALENDAR,
      source: 'DEFAULT',
      name: DEFAULT_BANK_CALENDAR_NAME,
      timezone: 'Asia/Kolkata',
    };
  return {
    cal: calendarFromHours(row.weekly_hours ?? {}, row.holidays ?? []),
    source: 'TENANT',
    name: row.name,
    timezone: row.timezone,
  };
}

export function workingDaysOf(pair: { started: Date; ended: Date }, c: TenantCalendar): number {
  return workingDaysBetween(
    localDate(new Date(pair.started), c.timezone),
    localDate(new Date(pair.ended), c.timezone),
    c.cal,
  );
}

// --- Reports ---------------------------------------------------------------------------------------------------------------------

const sumBy = <T extends { n: number }>(rows: T[], key: (r: T) => string) => {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + r.n);
  return m;
};
const total = (rows: { n: number }[]) => rows.reduce((a, r) => a + r.n, 0);

export async function lenderFunnel(tx: Tx, f: Filter, period: string, now: Date): Promise<LenderFunnelDto> {
  const cur = periodOf(period);
  const prev = periodOf(shiftMonth(period, -1));
  const load = async (p: Period) => {
    // One transaction holds one connection, so the queries run one after the other.
    const leads = await countLeads(tx, f, p, 'none');
    const logins = await countLogins(tx, f, p, 'none');
    const sanctioned = await countFirstReached(tx, f, p, SANCTIONED, 'none');
    const disbursed = await countFirstReached(tx, f, p, DISBURSED, 'none');
    return { leads, logins, sanctioned, disbursed };
  };
  const c = await load(cur);
  const pv = await load(prev);
  const byLender = (rows: { lender_id: string; n: number }[]) => sumBy(rows, (r) => r.lender_id);
  const maps = {
    c: { logins: byLender(c.logins), sanctioned: byLender(c.sanctioned), disbursed: byLender(c.disbursed) },
    p: {
      logins: byLender(pv.logins),
      sanctioned: byLender(pv.sanctioned),
      disbursed: byLender(pv.disbursed),
    },
  };
  const ids = new Set<string>();
  for (const side of [maps.c, maps.p])
    for (const m of Object.values(side)) for (const k of m.keys()) ids.add(k);
  const names = await lenderNames(tx, ids);
  const counts = (s: typeof maps.c, id: string): FunnelCounts => ({
    logins: s.logins.get(id) ?? 0,
    sanctioned: s.sanctioned.get(id) ?? 0,
    disbursed: s.disbursed.get(id) ?? 0,
  });
  const lenders = [...ids]
    .map((id) => {
      const current = counts(maps.c, id);
      return {
        lenderId: id,
        lenderName: names.get(id) ?? id,
        current,
        previous: counts(maps.p, id),
        loginToSanctionPct: pct(current.sanctioned, current.logins),
        sanctionToDisbursalPct: pct(current.disbursed, current.sanctioned),
      };
    })
    .sort(
      (a, b) =>
        b.current.logins - a.current.logins ||
        a.lenderName.localeCompare(b.lenderName) ||
        a.lenderId.localeCompare(b.lenderId),
    );
  const totals = (x: typeof c) => ({
    leads: total(x.leads),
    logins: total(x.logins),
    sanctioned: total(x.sanctioned),
    disbursed: total(x.disbursed),
  });
  return {
    report: 'LENDER_FUNNEL',
    period,
    previousPeriod: prev.period,
    scope: f.scope,
    asOf: now.toISOString(),
    totals: { current: totals(c), previous: totals(pv) },
    lenders,
  };
}

export async function commissionGap(tx: Tx, f: Filter, period: string, now: Date): Promise<CommissionGapDto> {
  const cur = periodOf(period);
  const first = periodOf(shiftMonth(period, -5));
  const orgLevel = f.branchIds === null && f.userId === null;
  const earned = await earnedCommission(tx, f, first, cur, 'none');
  const received = orgLevel
    ? await statementReceived(tx, first, cur)
    : await matchedReceived(tx, f, first, cur, 'none');
  const unmatched = orgLevel ? await unmatchedReceived(tx, cur) : null;

  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(period, i - 5));
  const sumMonth = (rows: MoneyRow[], m: string) =>
    rows.filter((r) => r.month === m).reduce((a, r) => a + toPaise(r.amount), 0n);
  const perLender = (rows: MoneyRow[]) => {
    const m = new Map<string, bigint>();
    for (const r of rows)
      if (r.month === period) m.set(r.lender_id, (m.get(r.lender_id) ?? 0n) + toPaise(r.amount));
    return m;
  };
  const e = perLender(earned);
  const r = perLender(received);
  const names = await lenderNames(tx, [...e.keys(), ...r.keys()]);
  const lenders = [...new Set([...e.keys(), ...r.keys()])]
    .map((id) => ({
      lenderId: id,
      lenderName: names.get(id) ?? id,
      ...commissionFigures(e.get(id) ?? 0n, r.get(id) ?? 0n),
    }))
    .sort(
      (a, b) =>
        Number(toPaise(b.shortfall.amount) - toPaise(a.shortfall.amount)) ||
        a.lenderName.localeCompare(b.lenderName) ||
        a.lenderId.localeCompare(b.lenderId),
    );
  return {
    report: 'COMMISSION_GAP',
    period,
    scope: f.scope,
    asOf: now.toISOString(),
    totals: commissionFigures(sumMonth(earned, period), sumMonth(received, period)),
    unmatchedReceived: orgLevel ? inr(toPaise(unmatched)) : null,
    lenders,
    months: months.map((m) => ({
      period: m,
      earned: inr(sumMonth(earned, m)),
      received: inr(sumMonth(received, m)),
    })),
  };
}

const STAGES: TurnaroundStage[] = ['LEAD_TO_LOGIN', 'LOGIN_TO_SANCTION', 'SANCTION_TO_DISBURSAL'];

export async function turnaround(tx: Tx, f: Filter, period: string, now: Date): Promise<TurnaroundDto> {
  const p = periodOf(period);
  const c = await tenantCalendar(tx);
  const perStage: { stage: TurnaroundStage; pairs: StagePair[] }[] = [];
  for (const stage of STAGES) perStage.push({ stage, pairs: await stagePairs(tx, f, p, stage, 'none') });
  const names = await lenderNames(
    tx,
    perStage.flatMap((s) => s.pairs.map((x) => x.lender_id)),
  );
  return {
    report: 'TURNAROUND',
    period,
    scope: f.scope,
    asOf: now.toISOString(),
    calendar: { source: c.source, name: c.name, timezone: c.timezone },
    stages: perStage.map(({ stage, pairs }) => {
      const days = pairs.map((x) => ({ lenderId: x.lender_id, d: workingDaysOf(x, c) }));
      const byLender = new Map<string, number[]>();
      for (const x of days) byLender.set(x.lenderId, [...(byLender.get(x.lenderId) ?? []), x.d]);
      return {
        stage,
        count: days.length,
        averageWorkingDays: avg1(days.map((x) => x.d)),
        lenders: [...byLender.entries()]
          .map(([id, ds]) => ({
            lenderId: id,
            lenderName: names.get(id) ?? id,
            count: ds.length,
            averageWorkingDays: avg1(ds),
          }))
          .sort((a, b) => a.lenderName.localeCompare(b.lenderName) || a.lenderId.localeCompare(b.lenderId)),
      };
    }),
  };
}

/** The children of the filter's scope: RMs of a branch, or the branches of the caller's reach. A user has no children. */
export async function drilldown(
  tx: Tx,
  f: Filter,
  period: string,
  q: { cursor?: string; limit: number },
): Promise<DsaDrilldownList> {
  if (f.userId) return { data: [], meta: { nextCursor: null, limit: q.limit } };
  const level: 'BRANCH' | 'USER' = f.branchIds?.length === 1 ? 'USER' : 'BRANCH';
  const after = decodeCursor(q.cursor);
  const page =
    level === 'USER'
      ? await sql<{ id: string; name: string }>`
          select id, display_name as name from app_user
           where primary_branch_id = ${f.branchIds![0]!}
             and (${after?.k ?? null}::text is null or (display_name, id) > (${after?.k ?? ''}, ${after?.id ?? ''}))
           order by display_name, id limit ${q.limit + 1}`.execute(tx)
      : await sql<{ id: string; name: string }>`
          select id, name from branch
           where (${f.branchIds}::text[] is null or id = any(${f.branchIds}::text[]))
             and (${after?.k ?? null}::text is null or (name, id) > (${after?.k ?? ''}, ${after?.id ?? ''}))
           order by name, id limit ${q.limit + 1}`.execute(tx);
  const rows = page.rows.slice(0, q.limit);
  const nextCursor =
    page.rows.length > q.limit ? encodeCursor(rows[rows.length - 1]!.name, rows[rows.length - 1]!.id) : null;
  const dim: Dim = level === 'USER' ? 'user' : 'branch';
  const p = periodOf(period);
  const cal = await tenantCalendar(tx);
  const data: DsaDrilldownRow[] = [];
  if (rows.length > 0) {
    const keys = rows.map((r) => r.id);
    // Narrow to this page's children so the grouped queries read only what is shown.
    const child: Filter =
      level === 'USER'
        ? { ...f }
        : { ...f, branchIds: f.branchIds ? f.branchIds.filter((b) => keys.includes(b)) : keys };
    const fig = await figuresByKey(tx, child, p, dim, cal);
    for (const r of rows) data.push(drillRow(level, r.id, r.name, fig, (k) => k === r.id));
  }
  // The last page closes with what no child holds (a lead with no owner, a file owned by another branch's staff), so the rows
  // add up to the parent. All children are known here, not just this page's.
  if (nextCursor === null) {
    const all =
      level === 'USER'
        ? await sql<{
            id: string;
          }>`select id from app_user where primary_branch_id = ${f.branchIds![0]!}`.execute(tx)
        : await sql<{ id: string }>`
            select id from branch where (${f.branchIds}::text[] is null or id = any(${f.branchIds}::text[]))`.execute(
            tx,
          );
    const children = new Set(all.rows.map((r) => r.id));
    const fig = await figuresByKey(tx, f, p, dim, cal);
    const rest = drillRow(
      'UNASSIGNED',
      DSA_DRILLDOWN_UNASSIGNED_ID,
      level === 'USER' ? 'Unassigned or another branch' : 'No branch',
      fig,
      (k) => !children.has(k),
    );
    const empty =
      rest.leads + rest.logins + rest.sanctioned + rest.disbursed === 0 &&
      rest.earned.amount === '0.00' &&
      rest.received.amount === '0.00';
    if (!empty) data.push(rest);
  }
  return { data, meta: { nextCursor, limit: q.limit } };
}

/** The drill-down figures grouped by branch or user; the key '' holds rows with no branch or no owner. */
interface KeyedFigures {
  leads: Map<string, number>;
  logins: Map<string, number>;
  sanctioned: Map<string, number>;
  disbursed: Map<string, number>;
  earned: Map<string, bigint>;
  received: Map<string, bigint>;
  tat: Map<string, number[]>;
}

async function figuresByKey(
  tx: Tx,
  f: Filter,
  p: Period,
  dim: Dim,
  cal: TenantCalendar,
): Promise<KeyedFigures> {
  const key = (k: string | null) => k ?? '';
  const money = (xs: MoneyRow[]) => {
    const m = new Map<string, bigint>();
    for (const x of xs) m.set(key(x.k), (m.get(key(x.k)) ?? 0n) + toPaise(x.amount));
    return m;
  };
  const leads = sumBy(await countLeads(tx, f, p, dim), (r) => key(r.k));
  const logins = sumBy(await countLogins(tx, f, p, dim), (r) => key(r.k));
  const sanctioned = sumBy(await countFirstReached(tx, f, p, SANCTIONED, dim), (r) => key(r.k));
  const disbursed = sumBy(await countFirstReached(tx, f, p, DISBURSED, dim), (r) => key(r.k));
  const earned = money(await earnedCommission(tx, f, p, p, dim));
  const received = money(await matchedReceived(tx, f, p, p, dim));
  const tat = new Map<string, number[]>();
  for (const x of await stagePairs(tx, f, p, 'LOGIN_TO_SANCTION', dim)) {
    tat.set(key(x.k), [...(tat.get(key(x.k)) ?? []), workingDaysOf(x, cal)]);
  }
  return { leads, logins, sanctioned, disbursed, earned, received, tat };
}

/** One drill-down row: the sum of every key that `take` accepts. */
function drillRow(
  level: DsaDrilldownRow['level'],
  id: string,
  name: string,
  fig: KeyedFigures,
  take: (key: string) => boolean,
): DsaDrilldownRow {
  const count = (m: Map<string, number>) => [...m].reduce((a, [k, n]) => (take(k) ? a + n : a), 0);
  const paise = (m: Map<string, bigint>) => [...m].reduce((a, [k, n]) => (take(k) ? a + n : a), 0n);
  const days = [...fig.tat].flatMap(([k, ds]) => (take(k) ? ds : []));
  return {
    level,
    id,
    name,
    leads: count(fig.leads),
    logins: count(fig.logins),
    sanctioned: count(fig.sanctioned),
    disbursed: count(fig.disbursed),
    earned: inr(paise(fig.earned)),
    received: inr(paise(fig.received)),
    loginToSanctionAverageWorkingDays: avg1(days),
  };
}

// --- Routes ----------------------------------------------------------------------------------------------------------------------

function parse<T>(schema: { parse(v: unknown): T }, v: unknown): T {
  try {
    return schema.parse(v);
  } catch (err) {
    if (err instanceof ZodError) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'Invalid query.',
        err.issues.map((i) => ({ field: i.path.join('.') || 'query', issue: i.message })),
      );
    }
    throw err;
  }
}

export function registerDsaDashboardRoutes(router: Router, deps: ApiDeps): void {
  const run = <T>(
    req: Request,
    fn: (tx: Tx, f: Filter, period: string, ctx: RequestContext) => Promise<T>,
  ) => {
    const ctx = requireCtx(req);
    const reach = callerReach(ctx); // 403 before any read
    const q: DsaDashboardQuery = parse(DsaDashboardQuerySchema, req.query);
    const period = q.period ?? currentPeriod(ctx.now);
    return deps.txRunner.withTenantTx(ctx, async (tx) =>
      fn(tx, await resolveFilter(tx, reach, q), period, ctx),
    );
  };

  router.get('/reporting/lender-funnel', async (req, res) => {
    res.json(await run(req, (tx, f, period, ctx) => lenderFunnel(tx, f, period, ctx.now)));
  });
  router.get('/reporting/commission-gap', async (req, res) => {
    res.json(await run(req, (tx, f, period, ctx) => commissionGap(tx, f, period, ctx.now)));
  });
  router.get('/reporting/turnaround', async (req, res) => {
    res.json(await run(req, (tx, f, period, ctx) => turnaround(tx, f, period, ctx.now)));
  });
  router.get('/reporting/drilldown', async (req, res) => {
    const ctx = requireCtx(req);
    const reach = callerReach(ctx);
    const q = parse(DsaDrilldownQuerySchema, req.query);
    const period = q.period ?? currentPeriod(ctx.now);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) =>
      drilldown(tx, await resolveFilter(tx, reach, q), period, q),
    );
    res.json(body);
  });
}
