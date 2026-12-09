// Staff incentives (task F-04; finance lane, owner Devyani, built by Bhushan 2026-12-08; migration 0180). A monthly variable share for staff,
// paid by slab of achievement against each user's APPROVED monthly target.
//   GET   /v1/staff-incentives/plans                     incentive.read
//   POST  /v1/staff-incentives/plans                     incentive.manage; Idempotency-Key
//   PUT   /v1/staff-incentives/plans/{id}                incentive.manage; If-Match
//   GET   /v1/staff-incentives/runs                      incentive.read
//   POST  /v1/staff-incentives/runs                      incentive.manage; Idempotency-Key; body { period }: prepare a month that has ended
//   GET   /v1/staff-incentives/runs/{id}                 incentive.read; the lines in the reader's scope
//   POST  /v1/staff-incentives/runs/{id}/approval        incentive.approve; If-Match; step-up; not by the person who prepared it (SOD-04)
//   POST  /v1/staff-incentives/runs/{id}/cancellation    incentive.manage; If-Match; a draft only
//   GET   /v1/staff-incentives/runs/{id}/payroll-file    incentive.manage or incentive.approve, and export.run; an approved run only; CSV
//   PATCH /v1/staff-incentives/lines/{id}                incentive.manage; If-Match; an adjustment with its reason, on a draft only
//   GET   /v1/staff-incentives/me                        any staff user: their own lines of approved months
//
// Who is paid: everyone who held the plan's role at some time in the month (UserDirectoryPort), so someone who left since is still in the
// run. Targets and actuals come through StaffPerformancePort (the reporting read model); this module never reads those tables. A draft is
// never recalculated: it is cancelled and the month is prepared again, so no line is ever deleted. Every change is audited in the same
// transaction, and the run's preparation, approval and cancellation are outbox events (ids, month, count and total only).
import {
  AdjustIncentiveLineSchema,
  AppError,
  CancelIncentiveRunSchema,
  CreateIncentivePlanSchema,
  CreateIncentiveRunSchema,
  INCENTIVE_PAYROLL_COLUMNS,
  IncentiveSlabsSchema,
  ListIncentivePlansQuerySchema,
  ListIncentiveRunsQuerySchema,
  MyIncentivesQuerySchema,
  UpdateIncentivePlanSchema,
  type IncentiveLine,
  type IncentivePlan,
  type IncentiveRun,
  type IncentiveSlab,
  type MyIncentiveItem,
  type PermissionCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import { requireFinancialStepUp } from '../../http/financial-step-up';
import { requireAnyPermission } from '../../http/permissions';
import { decodeCursor, encodeCursor, idempotencyKey, ifMatchVersion, requireCtx } from '../../http/request';
import type { ApiDeps } from '../types';
import {
  bpsToPct,
  calculateIncentive,
  formatSignedPaise,
  parseSignedPaise,
  utcMonth,
} from './staff-incentive-calc';

type Row = Record<string, unknown>;

// 'sip', 'sir' and 'sil' are not among the frozen ID_PREFIXES, so the ids are made here (as F-07, F-08 and F-09 do).
const nextUlid = monotonicFactory();
const newId = (prefix: 'sip' | 'sir' | 'sil') => `${prefix}_${nextUlid()}`;

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const money = (v: unknown): string => {
  const s = String(v);
  return /^-?\d+\.\d{2}$/.test(s) ? s : Number(s).toFixed(2);
};
/** A count is shown without decimals, rupees with two. */
const value = (v: unknown, metric: string): string =>
  metric === 'DISBURSEMENT_AMOUNT' ? money(v) : String(Math.round(Number(v)));

function toPlan(r: Row): IncentivePlan {
  return {
    id: String(r.id),
    name: String(r.name),
    roleCode: String(r.role_code),
    metricCode: r.metric_code as IncentivePlan['metricCode'],
    slabs: r.slabs as IncentiveSlab[],
    capAmount: r.cap_amount === null ? null : money(r.cap_amount),
    effectiveFrom: String(r.effective_from),
    effectiveTo: r.effective_to === null ? null : String(r.effective_to),
    status: r.status as IncentivePlan['status'],
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    lockVersion: Number(r.lock_version),
  };
}

function toRun(r: Row): IncentiveRun {
  return {
    id: String(r.id),
    period: String(r.period),
    status: r.status as IncentiveRun['status'],
    lineCount: Number(r.line_count),
    totalAmount: money(r.total_amount),
    preparedBy: String(r.prepared_by),
    preparedAt: iso(r.prepared_at),
    approvedBy: r.approved_by === null ? null : String(r.approved_by),
    approvedAt: isoOrNull(r.approved_at),
    cancelledAt: isoOrNull(r.cancelled_at),
    cancelReason: r.cancel_reason === null ? null : String(r.cancel_reason),
    exportedAt: isoOrNull(r.exported_at),
    lockVersion: Number(r.lock_version),
  };
}

function toLine(r: Row): IncentiveLine {
  const metric = String(r.metric_code);
  return {
    id: String(r.id),
    runId: String(r.run_id),
    planId: String(r.plan_id),
    planName: String(r.plan_name ?? ''),
    userId: String(r.user_id),
    userDisplayName: String(r.user_display_name),
    branchId: r.branch_id === null ? null : String(r.branch_id),
    metricCode: metric as IncentiveLine['metricCode'],
    targetValue: r.target_value === null ? null : value(r.target_value, metric),
    actualValue: value(r.actual_value, metric),
    achievementPct: bpsToPct(r.achievement_bps === null ? null : Number(r.achievement_bps)),
    slab: (r.slab as IncentiveSlab | null) ?? null,
    outcome: r.outcome as IncentiveLine['outcome'],
    calculatedAmount: money(r.calculated_amount),
    adjustmentAmount: money(r.adjustment_amount),
    adjustmentReason: r.adjustment_reason === null ? null : String(r.adjustment_reason),
    finalAmount: money(r.final_amount),
    lockVersion: Number(r.lock_version),
  };
}

/** Which lines a reader of incentive.read may see: all (TENANT), those of their branches (BRANCH), or their own (OWN). */
interface LineScope {
  tenantWide: boolean;
  branchIds: string[];
  ownUserId: string | null;
}

function lineScope(ctx: RequestContext, codes: readonly PermissionCode[]): LineScope {
  const scope: LineScope = { tenantWide: false, branchIds: [], ownUserId: null };
  for (const g of ctx.principal.grants.filter((x) => codes.includes(x.code))) {
    if (g.scope === 'TENANT') return { tenantWide: true, branchIds: [], ownUserId: null };
    if (g.scope === 'BRANCH') {
      scope.branchIds.push(...g.branchIds);
      if (ctx.principal.primaryBranchId) scope.branchIds.push(ctx.principal.primaryBranchId);
    }
    if (g.scope === 'OWN') scope.ownUserId = ctx.principal.id;
  }
  return scope;
}

const lineScopeSql = (s: LineScope) =>
  s.tenantWide
    ? sql`true`
    : sql`(l.branch_id = any(${s.branchIds}::text[]) or l.user_id = ${s.ownUserId ?? ''})`;

/** The codes whose holders read everything: they act on the whole run, so they see every line of it. */
const RUN_WIDE: PermissionCode[] = ['incentive.read', 'incentive.manage', 'incentive.approve'];

async function emit(deps: ApiDeps, tx: Tx, ctx: RequestContext, eventType: string, run: Row) {
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                              correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${eventType}, 1, 'STAFF_INCENTIVE_RUN', ${String(run.id)},
            ${JSON.stringify({ runId: run.id, period: run.period, status: run.status, lineCount: Number(run.line_count), totalAmount: money(run.total_amount) })}::jsonb,
            ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
}

async function loadRunForUpdate(tx: Tx, id: string, version: number): Promise<Row> {
  const r = (await sql<Row>`select * from staff_incentive_run where id = ${id} for update`.execute(tx))
    .rows[0];
  if (!r) throw AppError.of('NOT_FOUND', 'Incentive run not found.');
  if (Number(r.lock_version) !== version) {
    throw AppError.of('VERSION_CONFLICT', 'The run was changed by someone else. Reload it and try again.');
  }
  return r;
}

function requireDraft(run: Row, action: string) {
  if (run.status !== 'DRAFT') {
    throw AppError.of(
      'INVALID_STATE',
      `Only a draft run can be ${action}; this one is ${String(run.status)}.`,
      [{ field: 'status', issue: String(run.status) }],
    );
  }
}

/** Refuses when another ACTIVE plan for the same role and metric shares a month with [from, to]. */
async function assertNoOverlap(
  tx: Tx,
  plan: { id: string | null; roleCode: string; metricCode: string; from: string; to: string | null },
) {
  const clash = await sql<Row>`
    select id from staff_incentive_plan
     where status = 'ACTIVE' and role_code = ${plan.roleCode} and metric_code = ${plan.metricCode}
       and (${plan.id}::text is null or id <> ${plan.id})
       and (effective_to is null or effective_to >= ${plan.from})
       and (${plan.to}::text is null or effective_from <= ${plan.to})
     limit 1`.execute(tx);
  if (clash.rows[0]) {
    throw AppError.of(
      'EFFECTIVE_OVERLAP',
      'Another active plan already pays this role on this metric in some of these months. Set its last month or retire it first.',
      [{ field: 'effectiveFrom', issue: 'PLAN_MONTHS_OVERLAP' }],
    );
  }
}

/** Works out a month: one line per active plan covering it and per user who held the plan's role in the month. */
async function prepareRun(deps: ApiDeps, tx: Tx, ctx: RequestContext, period: string): Promise<Row> {
  if (period >= utcMonth(ctx.now)) {
    throw AppError.of('VALIDATION_ERROR', 'A month can be prepared only once it has ended.', [
      { field: 'period', issue: 'MONTH_NOT_OVER' },
    ]);
  }
  const live =
    await sql<Row>`select id from staff_incentive_run where period = ${period} and status <> 'CANCELLED'`.execute(
      tx,
    );
  if (live.rows[0]) {
    throw AppError.of(
      'INVALID_STATE',
      'This month already has a run. Cancel the draft to prepare it again.',
      [{ field: 'period', issue: 'RUN_EXISTS' }],
    );
  }
  const plans = (
    await sql<Row>`
      select * from staff_incentive_plan
       where status = 'ACTIVE' and effective_from <= ${period} and (effective_to is null or effective_to >= ${period})
       order by role_code, metric_code, id`.execute(tx)
  ).rows;
  if (plans.length === 0) {
    throw AppError.of('VALIDATION_ERROR', 'No active incentive plan covers this month.', [
      { field: 'period', issue: 'NO_ACTIVE_PLAN' },
    ]);
  }
  const directory = deps.userDirectoryPort;
  const performance = deps.staffPerformancePort;
  if (!directory?.listUsersWithRoleBetween || !performance) {
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Staff incentives are not available on this deployment.');
  }

  const [y, m] = period.split('-').map(Number) as [number, number];
  const fromIso = `${period}-01T00:00:00.000Z`;
  const toIso = new Date(Date.UTC(y, m, 1)).toISOString();
  const runId = newId('sir');
  await sql`
    insert into staff_incentive_run (id, tenant_id, period, status, prepared_by, prepared_at, created_by, updated_by)
    values (${runId}, ${ctx.principal.tenantId}, ${period}, 'DRAFT', ${ctx.principal.id}, ${ctx.now}, ${ctx.principal.id},
            ${ctx.principal.id})`.execute(tx);

  let total = 0n;
  let count = 0;
  for (const plan of plans) {
    const metric = String(plan.metric_code) as IncentivePlan['metricCode'];
    const users = await directory.listUsersWithRoleBetween(tx, String(plan.role_code), fromIso, toIso);
    if (users.length === 0) continue;
    const results = await performance.monthlyResults(tx, {
      period,
      metricCode: metric,
      userIds: users.map((u) => u.userId),
    });
    const slabs = IncentiveSlabsSchema.parse(plan.slabs);
    for (const [i, u] of users.entries()) {
      const res = results[i]!;
      const calc = calculateIncentive({
        metricCode: metric,
        slabs,
        capAmount: plan.cap_amount === null ? null : money(plan.cap_amount),
        targetValue: res.targetValue,
        actualValue: res.actualValue,
      });
      const amount = formatSignedPaise(calc.amountPaise);
      await sql`
        insert into staff_incentive_line (id, tenant_id, run_id, plan_id, user_id, user_display_name, branch_id, metric_code, target_value,
                                          actual_value, achievement_bps, slab, outcome, calculated_amount, adjustment_amount, final_amount,
                                          created_by, updated_by)
        values (${newId('sil')}, ${ctx.principal.tenantId}, ${runId}, ${String(plan.id)}, ${u.userId},
                ${(u.displayName || u.userId).slice(0, 200)}, ${u.primaryBranchId}, ${metric}, ${res.targetValue}::numeric,
                ${res.actualValue}::numeric, ${calc.achievementBps}, ${calc.slab ? JSON.stringify(calc.slab) : null}::jsonb, ${calc.outcome},
                ${amount}::numeric, 0, ${amount}::numeric, ${ctx.principal.id}, ${ctx.principal.id})`.execute(
        tx,
      );
      total += calc.amountPaise;
      count += 1;
    }
  }
  const run = (
    await sql<Row>`
      update staff_incentive_run set line_count = ${count}, total_amount = ${formatSignedPaise(total)}::numeric
       where id = ${runId} returning *`.execute(tx)
  ).rows[0]!;
  await emit(deps, tx, ctx, 'staff_incentive.run_prepared', run);
  await deps.audit.record(tx, ctx, {
    action: 'staff_incentive.run_prepared',
    entityType: 'STAFF_INCENTIVE_RUN',
    entityId: runId,
    after: {
      period,
      lineCount: count,
      totalAmount: formatSignedPaise(total),
      planIds: plans.map((p) => p.id),
    },
    permissionUsed: 'incentive.manage',
  });
  return run;
}

async function runDetail(tx: Tx, ctx: RequestContext, id: string) {
  const run = (await sql<Row>`select * from staff_incentive_run where id = ${id}`.execute(tx)).rows[0];
  if (!run) throw AppError.of('NOT_FOUND', 'Incentive run not found.');
  const scope = lineScope(ctx, RUN_WIDE);
  const lines = (
    await sql<Row>`
      select l.*, p.name as plan_name
        from staff_incentive_line l join staff_incentive_plan p on p.id = l.plan_id
       where l.run_id = ${id} and ${lineScopeSql(scope)}
       order by l.user_display_name, p.name, l.id`.execute(tx)
  ).rows;
  return { ...toRun(run), lines: lines.map(toLine) };
}

/** A CSV cell: quoted, inner quotes doubled, and a leading formula character neutralised. */
function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function registerStaffIncentiveRoutes(router: Router, deps: ApiDeps): void {
  // ---- plans ----------------------------------------------------------------------------------------------------------------------------
  router.get('/staff-incentives/plans', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(deps.authz, ctx, RUN_WIDE);
    const q = ListIncentivePlansQuerySchema.parse(req.query);
    const rows = await deps.txRunner.withTenantTx(
      ctx,
      async (tx) =>
        (
          await sql<Row>`
          select * from staff_incentive_plan where ${q.status ? sql`status = ${q.status}` : sql`true`}
           order by status, role_code, metric_code, effective_from desc, id`.execute(tx)
        ).rows,
    );
    res.json({ data: rows.map(toPlan), meta: { nextCursor: null, limit: rows.length } });
  });

  router.post('/staff-incentives/plans', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'incentive.manage');
    const key = idempotencyKey(req);
    const input = CreateIncentivePlanSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/v1/staff-incentives/plans', body: input },
        async () => {
          await assertNoOverlap(tx, {
            id: null,
            roleCode: input.roleCode,
            metricCode: input.metricCode,
            from: input.effectiveFrom,
            to: input.effectiveTo ?? null,
          });
          const id = newId('sip');
          const r = (
            await sql<Row>`
            insert into staff_incentive_plan (id, tenant_id, name, role_code, metric_code, slabs, cap_amount, effective_from, effective_to,
                                              created_by, updated_by)
            values (${id}, ${ctx.principal.tenantId}, ${input.name}, ${input.roleCode}, ${input.metricCode},
                    ${JSON.stringify(input.slabs)}::jsonb, ${input.capAmount ?? null}::numeric, ${input.effectiveFrom},
                    ${input.effectiveTo ?? null}, ${ctx.principal.id}, ${ctx.principal.id})
            returning *`.execute(tx)
          ).rows[0]!;
          await deps.audit.record(tx, ctx, {
            action: 'staff_incentive.plan_created',
            entityType: 'STAFF_INCENTIVE_PLAN',
            entityId: id,
            after: { ...toPlan(r), createdAt: undefined, updatedAt: undefined },
            permissionUsed: 'incentive.manage',
          });
          return { status: 201, body: toPlan(r), resourceRef: id };
        },
      ),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  router.put('/staff-incentives/plans/:id', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'incentive.manage');
    const version = ifMatchVersion(req);
    const input = UpdateIncentivePlanSchema.parse(req.body);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const cur = (
        await sql<Row>`select * from staff_incentive_plan where id = ${String(req.params.id)} for update`.execute(
          tx,
        )
      ).rows[0];
      if (!cur) throw AppError.of('NOT_FOUND', 'Incentive plan not found.');
      if (Number(cur.lock_version) !== version) {
        throw AppError.of(
          'VERSION_CONFLICT',
          'The plan was changed by someone else. Reload it and try again.',
        );
      }
      const metric = String(cur.metric_code);
      const slabs = input.slabs ?? (cur.slabs as IncentiveSlab[]);
      if (metric !== 'DISBURSEMENT_AMOUNT' && slabs.some((s) => s.rateBps !== undefined)) {
        throw AppError.of(
          'VALIDATION_ERROR',
          'A rate is paid on the amount disbursed, so only a DISBURSEMENT_AMOUNT plan can use one.',
          [{ field: 'slabs', issue: 'RATE_NEEDS_DISBURSEMENT' }],
        );
      }
      const effectiveTo =
        input.effectiveTo === undefined ? (cur.effective_to as string | null) : input.effectiveTo;
      if (effectiveTo !== null && effectiveTo < String(cur.effective_from)) {
        throw AppError.of('VALIDATION_ERROR', 'The last month cannot be before the first.', [
          { field: 'effectiveTo', issue: 'BEFORE_FIRST_MONTH' },
        ]);
      }
      const status = input.status ?? String(cur.status);
      if (status === 'ACTIVE') {
        await assertNoOverlap(tx, {
          id: String(cur.id),
          roleCode: String(cur.role_code),
          metricCode: metric,
          from: String(cur.effective_from),
          to: effectiveTo,
        });
      }
      const capAmount = input.capAmount === undefined ? cur.cap_amount : input.capAmount;
      const r = (
        await sql<Row>`
          update staff_incentive_plan
             set name = ${input.name ?? String(cur.name)}, slabs = ${JSON.stringify(slabs)}::jsonb,
                 cap_amount = ${capAmount === null ? null : String(capAmount)}::numeric, effective_to = ${effectiveTo},
                 status = ${status}, lock_version = lock_version + 1, updated_by = ${ctx.principal.id}
           where id = ${String(cur.id)}
          returning *`.execute(tx)
      ).rows[0]!;
      await deps.audit.record(tx, ctx, {
        action: 'staff_incentive.plan_updated',
        entityType: 'STAFF_INCENTIVE_PLAN',
        entityId: String(cur.id),
        before: { ...toPlan(cur), createdAt: undefined, updatedAt: undefined },
        after: { ...toPlan(r), createdAt: undefined, updatedAt: undefined },
        permissionUsed: 'incentive.manage',
      });
      return toPlan(r);
    });
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });

  // ---- runs -----------------------------------------------------------------------------------------------------------------------------
  router.get('/staff-incentives/runs', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(deps.authz, ctx, RUN_WIDE);
    const q = ListIncentiveRunsQuerySchema.parse(req.query);
    const after = decodeCursor(q.cursor);
    const rows = await deps.txRunner.withTenantTx(
      ctx,
      async (tx) =>
        (
          await sql<Row>`
          select * from staff_incentive_run
           where ${q.status ? sql`status = ${q.status}` : sql`true`}
             and ${after ? sql`(period, id) < (${after.k}, ${after.id})` : sql`true`}
           order by period desc, id desc
           limit ${q.limit + 1}`.execute(tx)
        ).rows,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    res.json({
      data: page.map(toRun),
      meta: {
        nextCursor: rows.length > q.limit && last ? encodeCursor(String(last.period), String(last.id)) : null,
        limit: q.limit,
      },
    });
  });

  router.post('/staff-incentives/runs', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'incentive.manage');
    const key = idempotencyKey(req);
    const input = CreateIncentiveRunSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/v1/staff-incentives/runs', body: input },
        async () => {
          const run = await prepareRun(deps, tx, ctx, input.period);
          return { status: 201, body: await runDetail(tx, ctx, String(run.id)), resourceRef: String(run.id) };
        },
      ),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  router.get('/staff-incentives/runs/:id', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(deps.authz, ctx, RUN_WIDE);
    const body = await deps.txRunner.withTenantTx(ctx, (tx) => runDetail(tx, ctx, String(req.params.id)));
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });

  router.post('/staff-incentives/runs/:id/approval', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'incentive.approve');
    const version = ifMatchVersion(req);
    requireFinancialStepUp(deps.authz, ctx);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const run = await loadRunForUpdate(tx, String(req.params.id), version);
      requireDraft(run, 'approved');
      if (run.prepared_by === ctx.principal.id) {
        throw AppError.of('SOD_VIOLATION', 'You prepared this month, so someone else must approve it.', [
          { field: 'approvedBy', issue: 'SAME_AS_PREPARER' },
        ]);
      }
      const r = (
        await sql<Row>`
          update staff_incentive_run
             set status = 'APPROVED', approved_by = ${ctx.principal.id}, approved_at = ${ctx.now}, lock_version = lock_version + 1,
                 updated_by = ${ctx.principal.id}
           where id = ${String(run.id)} returning *`.execute(tx)
      ).rows[0]!;
      await emit(deps, tx, ctx, 'staff_incentive.run_approved', r);
      await deps.audit.record(tx, ctx, {
        action: 'staff_incentive.run_approved',
        entityType: 'STAFF_INCENTIVE_RUN',
        entityId: String(r.id),
        before: { status: 'DRAFT' },
        after: {
          status: 'APPROVED',
          period: r.period,
          lineCount: Number(r.line_count),
          totalAmount: money(r.total_amount),
        },
        permissionUsed: 'incentive.approve',
      });
      return runDetail(tx, ctx, String(r.id));
    });
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });

  router.post('/staff-incentives/runs/:id/cancellation', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'incentive.manage');
    const version = ifMatchVersion(req);
    const input = CancelIncentiveRunSchema.parse(req.body);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const run = await loadRunForUpdate(tx, String(req.params.id), version);
      requireDraft(run, 'cancelled');
      const r = (
        await sql<Row>`
          update staff_incentive_run
             set status = 'CANCELLED', cancelled_by = ${ctx.principal.id}, cancelled_at = ${ctx.now}, cancel_reason = ${input.reason},
                 lock_version = lock_version + 1, updated_by = ${ctx.principal.id}
           where id = ${String(run.id)} returning *`.execute(tx)
      ).rows[0]!;
      await emit(deps, tx, ctx, 'staff_incentive.run_cancelled', r);
      await deps.audit.record(tx, ctx, {
        action: 'staff_incentive.run_cancelled',
        entityType: 'STAFF_INCENTIVE_RUN',
        entityId: String(r.id),
        before: { status: 'DRAFT' },
        after: { status: 'CANCELLED', period: r.period, reason: input.reason },
        permissionUsed: 'incentive.manage',
      });
      return runDetail(tx, ctx, String(r.id));
    });
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });

  router.get('/staff-incentives/runs/:id/payroll-file', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(deps.authz, ctx, ['incentive.manage', 'incentive.approve']);
    deps.authz.requirePermission(ctx, 'export.run');
    const { csv, period } = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const run = (
        await sql<Row>`select * from staff_incentive_run where id = ${String(req.params.id)} for update`.execute(
          tx,
        )
      ).rows[0];
      if (!run) throw AppError.of('NOT_FOUND', 'Incentive run not found.');
      if (run.status !== 'APPROVED') {
        throw AppError.of('INVALID_STATE', 'Only an approved month goes to payroll.', [
          { field: 'status', issue: String(run.status) },
        ]);
      }
      const lines = (
        await sql<Row>`
          select l.*, p.name as plan_name
            from staff_incentive_line l join staff_incentive_plan p on p.id = l.plan_id
           where l.run_id = ${String(run.id)}
           order by l.user_display_name, p.name, l.id`.execute(tx)
      ).rows.map(toLine);
      await sql`
        update staff_incentive_run set exported_at = ${ctx.now}, lock_version = lock_version + 1, updated_by = ${ctx.principal.id}
         where id = ${String(run.id)}`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'staff_incentive.payroll_exported',
        entityType: 'STAFF_INCENTIVE_RUN',
        entityId: String(run.id),
        after: { period: run.period, rowCount: lines.length, totalAmount: money(run.total_amount) },
        permissionUsed: 'export.run',
      });
      const rows = lines.map((l) =>
        [
          String(run.period),
          l.userId,
          l.userDisplayName,
          l.branchId ?? '',
          l.planName,
          l.metricCode,
          l.targetValue ?? '',
          l.actualValue,
          l.achievementPct ?? '',
          l.calculatedAmount,
          l.adjustmentAmount,
          l.adjustmentReason ?? '',
          l.finalAmount,
        ]
          .map(csvCell)
          .join(','),
      );
      return {
        csv: [INCENTIVE_PAYROLL_COLUMNS.join(','), ...rows].join('\r\n') + '\r\n',
        period: String(run.period),
      };
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="staff-incentives-${period}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(csv);
  });

  // ---- lines ----------------------------------------------------------------------------------------------------------------------------
  router.patch('/staff-incentives/lines/:id', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'incentive.manage');
    const version = ifMatchVersion(req);
    const input = AdjustIncentiveLineSchema.parse(req.body);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const line = (
        await sql<Row>`select * from staff_incentive_line where id = ${String(req.params.id)} for update`.execute(
          tx,
        )
      ).rows[0];
      if (!line) throw AppError.of('NOT_FOUND', 'Incentive line not found.');
      const run = (
        await sql<Row>`select * from staff_incentive_run where id = ${String(line.run_id)} for update`.execute(
          tx,
        )
      ).rows[0]!;
      requireDraft(run, 'adjusted');
      if (Number(line.lock_version) !== version) {
        throw AppError.of(
          'VERSION_CONFLICT',
          'The line was changed by someone else. Reload it and try again.',
        );
      }
      const adjustment = parseSignedPaise(input.adjustmentAmount);
      const calculated = parseSignedPaise(money(line.calculated_amount));
      const final = calculated + adjustment;
      if (final < 0n) {
        throw AppError.of('VALIDATION_ERROR', 'An adjustment cannot take the amount below zero.', [
          { field: 'adjustmentAmount', issue: 'BELOW_ZERO' },
        ]);
      }
      const reason = adjustment === 0n ? null : (input.reason ?? null);
      const oldFinal = parseSignedPaise(money(line.final_amount));
      const r = (
        await sql<Row>`
          update staff_incentive_line
             set adjustment_amount = ${formatSignedPaise(adjustment)}::numeric, adjustment_reason = ${reason},
                 final_amount = ${formatSignedPaise(final)}::numeric, lock_version = lock_version + 1, updated_by = ${ctx.principal.id}
           where id = ${String(line.id)} returning *`.execute(tx)
      ).rows[0]!;
      const total = parseSignedPaise(money(run.total_amount)) - oldFinal + final;
      await sql`
        update staff_incentive_run set total_amount = ${formatSignedPaise(total)}::numeric, lock_version = lock_version + 1,
               updated_by = ${ctx.principal.id}
         where id = ${String(run.id)}`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'staff_incentive.line_adjusted',
        entityType: 'STAFF_INCENTIVE_RUN',
        entityId: String(run.id),
        before: {
          lineId: line.id,
          adjustmentAmount: money(line.adjustment_amount),
          finalAmount: money(line.final_amount),
        },
        after: {
          lineId: line.id,
          adjustmentAmount: formatSignedPaise(adjustment),
          finalAmount: formatSignedPaise(final),
          reason,
        },
        permissionUsed: 'incentive.manage',
      });
      const plan = (
        await sql<Row>`select name from staff_incentive_plan where id = ${String(r.plan_id)}`.execute(tx)
      ).rows[0];
      return toLine({ ...r, plan_name: plan?.name ?? '' });
    });
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });

  // ---- the signed-in user's own --------------------------------------------------------------------------------------------------------
  router.get('/staff-incentives/me', async (req, res) => {
    const ctx = requireCtx(req);
    if (ctx.principal.kind !== 'USER') throw AppError.of('FORBIDDEN', 'Only a staff user has incentives.');
    const q = MyIncentivesQuerySchema.parse(req.query);
    const items = await deps.txRunner.withTenantTx(
      ctx,
      async (tx) =>
        (
          await sql<Row>`
          select r.period, p.name as plan_name, l.metric_code, l.target_value, l.actual_value, l.achievement_bps, l.outcome,
                 l.final_amount
            from staff_incentive_line l
            join staff_incentive_run r on r.id = l.run_id and r.status = 'APPROVED'
            join staff_incentive_plan p on p.id = l.plan_id
           where l.user_id = ${ctx.principal.id}
           order by r.period desc, p.name, l.id
           limit ${q.limit}`.execute(tx)
        ).rows,
    );
    const data: MyIncentiveItem[] = items.map((r) => {
      const metric = String(r.metric_code);
      return {
        period: String(r.period),
        planName: String(r.plan_name),
        metricCode: metric as MyIncentiveItem['metricCode'],
        targetValue: r.target_value === null ? null : value(r.target_value, metric),
        actualValue: value(r.actual_value, metric),
        achievementPct: bpsToPct(r.achievement_bps === null ? null : Number(r.achievement_bps)),
        outcome: r.outcome as MyIncentiveItem['outcome'],
        finalAmount: money(r.final_amount),
      };
    });
    res.json({ data, meta: { nextCursor: null, limit: q.limit } });
  });
}
