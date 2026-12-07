// apps/api/src/modules/crm/visits/service.ts — owner: Bhushan (task F-06, field visit planning; migration 0171).
// A field RM plans the day's visits (visit_plan), marks each visited (a VISIT activity through the ActivityPort; a location only when
// the RM agrees to share it) or missed (with a reason, and one follow-up task). Managers read planned against done for their people.
// Permissions are existing ones: activity.create for an RM's own plan, attendance.manage for the manager view, each at its own scope.
import {
  AppError,
  type CreateVisitPlanInput,
  type ListVisitPlansQuery,
  type MarkMissedInput,
  type MarkVisitedInput,
  type RequestContext,
  type Tx,
  type UpdateVisitPlanInput,
  type VisitPlanResource,
  type VisitSummaryRow,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import type { ApiDeps } from '../../types';

const nextUlid = monotonicFactory();

export const VISIT_DAY_END_JOB = 'VISIT_DAY_END';
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The calendar date in India (where the visits happen) for an instant. Reads only the context clock. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** When the day-end sweep for `date` runs: five past midnight India time after that date. */
export function dayEndRunAt(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + DAY_MS + 5 * 60 * 1000 - IST_OFFSET_MS);
}

interface PlanRow {
  id: string;
  owner_user_id: string;
  branch_id: string;
  visit_date: string | Date;
  subject_type: 'LEAD' | 'LOAN_APPLICATION';
  subject_id: string;
  planned_slot: number;
  status: 'PLANNED' | 'DONE' | 'MISSED' | 'CANCELLED';
  activity_id: string | null;
  visited_at: Date | null;
  miss_reason: string | null;
  latitude: string | null;
  longitude: string | null;
  accuracy_m: string | null;
  lock_version: number;
}

const COLUMNS = sql`id, owner_user_id, branch_id, to_char(visit_date, 'YYYY-MM-DD') AS visit_date, subject_type, subject_id,
  planned_slot, status, activity_id, visited_at, miss_reason, latitude, longitude, accuracy_m, lock_version`;

const num = (v: string | null) => (v === null ? null : Number(v));

function toResource(r: PlanRow): VisitPlanResource {
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    visitDate: String(r.visit_date).slice(0, 10),
    subjectType: r.subject_type,
    subjectId: r.subject_id,
    plannedSlot: r.planned_slot,
    status: r.status,
    activityId: r.activity_id,
    visitedAt: r.visited_at ? new Date(r.visited_at).toISOString() : null,
    missReason: r.miss_reason,
    latitude: num(r.latitude),
    longitude: num(r.longitude),
    accuracyM: num(r.accuracy_m),
    lockVersion: r.lock_version,
  };
}

type Deps = Pick<ApiDeps, 'txRunner' | 'authz' | 'audit' | 'taskPort' | 'activityPort' | 'enqueueJob'>;

export class VisitPlanService {
  constructor(private readonly deps: Deps) {}

  // ---- scope ---------------------------------------------------------------------------------------------------------------

  /** The record exists in the caller's tenant and the caller's activity.create grant covers it; otherwise 404 (never reveal existence). */
  private async subjectBranch(
    tx: Tx,
    ctx: RequestContext,
    type: 'LEAD' | 'LOAN_APPLICATION',
    id: string,
  ): Promise<string> {
    const p = ctx.principal;
    const row =
      type === 'LEAD'
        ? (
            await sql<{ branch_id: string; owner: string | null }>`
              SELECT branch_id, owner_user_id AS owner FROM lead WHERE tenant_id = ${p.tenantId} AND id = ${id}`.execute(
              tx,
            )
          ).rows[0]
        : (
            await sql<{ branch_id: string; owner: string | null }>`
              SELECT branch_id, sales_owner_id AS owner FROM loan_application WHERE tenant_id = ${p.tenantId} AND id = ${id}`.execute(
              tx,
            )
          ).rows[0];
    let covered = false;
    if (row) {
      for (const g of p.grants.filter((x) => x.code === 'activity.create')) {
        if (g.scope === 'TENANT') covered = true;
        else if (g.scope === 'BRANCH') {
          const branches = new Set([
            ...(g.branchIds ?? []),
            ...(p.primaryBranchId ? [p.primaryBranchId] : []),
          ]);
          if (branches.has(row.branch_id)) covered = true;
        } else if (g.scope === 'TEAM') {
          if (row.owner && new Set([p.id, ...(p.managedTeamMemberIds ?? [])]).has(row.owner)) covered = true;
        } else if (g.scope === 'OWN' && row.owner === p.id) covered = true;
      }
    }
    if (!row || !covered) throw AppError.of('NOT_FOUND', 'Visit subject not found.');
    return row.branch_id;
  }

  /**
   * The people a manager may read: every user at TENANT scope (null), otherwise the caller and the team members the principal manages.
   * An attendance.manage grant is honoured at its own scope, as the attendance list does.
   */
  private managedUsers(ctx: RequestContext): string[] | null {
    const p = ctx.principal;
    const managing = p.grants.filter((g) => g.code === 'attendance.manage');
    if (managing.length === 0)
      throw AppError.of('FORBIDDEN', 'Forbidden: principal requires attendance.manage permission');
    if (managing.some((g) => g.scope === 'TENANT')) return null;
    return [p.id, ...(p.managedTeamMemberIds ?? [])];
  }

  private async lockPlan(tx: Tx, ctx: RequestContext, id: string): Promise<PlanRow> {
    const row = (
      await sql<PlanRow>`
        SELECT ${COLUMNS} FROM visit_plan
         WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id} AND owner_user_id = ${ctx.principal.id}
         FOR UPDATE`.execute(tx)
    ).rows[0];
    // A plan of someone else is reported as not found: an RM plans, marks and cancels only their own.
    if (!row) throw AppError.of('NOT_FOUND', `Visit plan ${id} not found.`);
    return row;
  }

  private static assertVersion(plan: PlanRow, expected: number): void {
    if (plan.lock_version !== expected) {
      throw AppError.of(
        'VERSION_CONFLICT',
        `Visit plan is at version ${plan.lock_version}, not ${expected}.`,
      );
    }
  }

  // ---- create / read -------------------------------------------------------------------------------------------------------

  async create(
    ctx: RequestContext,
    input: CreateVisitPlanInput,
    idempotencyKey: string,
  ): Promise<{ plan: VisitPlanResource; isReplayed: boolean }> {
    this.deps.authz.requirePermission(ctx, 'activity.create');
    const today = istDate(ctx.now);
    const horizon = istDate(new Date(ctx.now.getTime() + 60 * DAY_MS));
    if (input.visitDate < today || input.visitDate > horizon || Number.isNaN(Date.parse(input.visitDate))) {
      throw AppError.of('VALIDATION_ERROR', 'A visit is planned for today or up to 60 days ahead.', [
        { field: 'visitDate', issue: input.visitDate < today ? 'IN_THE_PAST' : 'TOO_FAR_AHEAD' },
      ]);
    }
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const result = await withIdempotency(
        tx,
        ctx,
        { key: idempotencyKey, method: 'POST', path: '/v1/visit-plans', body: input },
        async () => {
          const branchId = await this.subjectBranch(tx, ctx, input.subjectType, input.subjectId);
          const dup = await sql`
            SELECT 1 FROM visit_plan
             WHERE tenant_id = ${ctx.principal.tenantId} AND owner_user_id = ${ctx.principal.id} AND visit_date = ${input.visitDate}::date
               AND subject_type = ${input.subjectType} AND subject_id = ${input.subjectId} AND status IN ('PLANNED', 'DONE')`.execute(
            tx,
          );
          if (dup.rows.length > 0) {
            throw AppError.of('INVALID_STATE', 'This visit is already planned for that day.', [
              { field: 'subjectId', issue: 'VISIT_ALREADY_PLANNED' },
            ]);
          }
          let slot = input.plannedSlot;
          if (slot === undefined) {
            const max = (
              await sql<{ m: number | null }>`
                SELECT max(planned_slot)::int AS m FROM visit_plan
                 WHERE tenant_id = ${ctx.principal.tenantId} AND owner_user_id = ${ctx.principal.id} AND visit_date = ${input.visitDate}::date`.execute(
                tx,
              )
            ).rows[0]!.m;
            slot = (max ?? 0) + 1;
            if (slot > 50) {
              throw AppError.of('VALIDATION_ERROR', 'A day holds at most 50 planned visits.', [
                { field: 'plannedSlot', issue: 'TOO_MANY' },
              ]);
            }
          }
          const id = `vpl_${nextUlid()}`;
          const row = (
            await sql<PlanRow>`
              INSERT INTO visit_plan (id, tenant_id, owner_user_id, branch_id, visit_date, subject_type, subject_id, planned_slot,
                                      created_by, updated_by)
              VALUES (${id}, ${ctx.principal.tenantId}, ${ctx.principal.id}, ${branchId}, ${input.visitDate}::date,
                      ${input.subjectType}, ${input.subjectId}, ${slot}, ${ctx.principal.id}, ${ctx.principal.id})
              RETURNING ${COLUMNS}`.execute(tx)
          ).rows[0]!;
          await this.deps.audit.record(tx, ctx, {
            action: 'visit_plan.created',
            entityType: 'visit_plan',
            entityId: id,
            after: {
              visitDate: input.visitDate,
              subjectType: input.subjectType,
              subjectId: input.subjectId,
              plannedSlot: slot,
            },
          });
          await this.ensureDayEndScheduled(tx, ctx.principal.tenantId, input.visitDate);
          return { status: 201, body: toResource(row) };
        },
      );
      return { plan: result.body as VisitPlanResource, isReplayed: result.replayed === true };
    });
  }

  /** One day-end sweep per tenant and date, booked when the first plan for that date is made. */
  private async ensureDayEndScheduled(tx: Tx, tenantId: string, date: string): Promise<void> {
    const pending = await sql`
      SELECT 1 FROM job_queue
       WHERE tenant_id = ${tenantId} AND job_type = ${VISIT_DAY_END_JOB} AND status = 'PENDING' AND payload->>'date' = ${date}
       LIMIT 1`.execute(tx);
    if (pending.rows.length === 0)
      await this.deps.enqueueJob?.(tx, tenantId, VISIT_DAY_END_JOB, { date }, dayEndRunAt(date));
  }

  async list(
    ctx: RequestContext,
    query: ListVisitPlansQuery,
  ): Promise<{ data: VisitPlanResource[]; limit: number }> {
    const limit = query.limit ?? 200;
    const owner = query.ownerUserId ?? ctx.principal.id;
    if (owner === ctx.principal.id) this.deps.authz.requirePermission(ctx, 'activity.create');
    else {
      const managed = this.managedUsers(ctx);
      if (managed !== null && !managed.includes(owner)) throw AppError.of('NOT_FOUND', 'Person not found.');
    }
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      if (owner !== ctx.principal.id) {
        // A tenant-wide manager may name anyone; a person who is not in this tenant is not found rather than an empty day.
        const known =
          await sql`SELECT 1 FROM app_user WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${owner}`.execute(
            tx,
          );
        if (known.rows.length === 0) throw AppError.of('NOT_FOUND', 'Person not found.');
      }
      const rows = (
        await sql<PlanRow>`
          SELECT ${COLUMNS} FROM visit_plan
           WHERE tenant_id = ${ctx.principal.tenantId} AND owner_user_id = ${owner} AND visit_date = ${query.date}::date
           ORDER BY planned_slot, id LIMIT ${limit}`.execute(tx)
      ).rows;
      return { data: rows.map(toResource), limit };
    });
  }

  /** Planned against done, per person, for the people the caller manages. */
  async summary(ctx: RequestContext, date: string): Promise<{ data: VisitSummaryRow[] }> {
    const managed = this.managedUsers(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const rows = (
        await sql<{
          owner_user_id: string;
          planned: number;
          done: number;
          missed: number;
          cancelled: number;
        }>`
          SELECT owner_user_id,
                 count(*) FILTER (WHERE status = 'PLANNED')::int AS planned,
                 count(*) FILTER (WHERE status = 'DONE')::int AS done,
                 count(*) FILTER (WHERE status = 'MISSED')::int AS missed,
                 count(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled
            FROM visit_plan
           WHERE tenant_id = ${ctx.principal.tenantId} AND visit_date = ${date}::date
             ${managed === null ? sql`` : sql`AND owner_user_id IN (${sql.join(managed)})`}
           GROUP BY owner_user_id ORDER BY owner_user_id`.execute(tx)
      ).rows;
      return {
        data: rows.map((r) => ({
          ownerUserId: r.owner_user_id,
          planned: r.planned,
          done: r.done,
          missed: r.missed,
          cancelled: r.cancelled,
        })),
      };
    });
  }

  // ---- change --------------------------------------------------------------------------------------------------------------

  async update(
    ctx: RequestContext,
    id: string,
    version: number,
    input: UpdateVisitPlanInput,
  ): Promise<VisitPlanResource> {
    this.deps.authz.requirePermission(ctx, 'activity.create');
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const plan = await this.lockPlan(tx, ctx, id);
      VisitPlanService.assertVersion(plan, version);
      if (plan.status !== 'PLANNED') {
        throw AppError.of('INVALID_STATE', `A ${plan.status} visit cannot be changed.`, [
          { field: 'status', issue: 'NOT_PLANNED' },
        ]);
      }
      const cancel = input.status === 'CANCELLED';
      const row = (
        await sql<PlanRow>`
          UPDATE visit_plan
             SET planned_slot = ${input.plannedSlot ?? plan.planned_slot}, status = ${cancel ? 'CANCELLED' : 'PLANNED'},
                 lock_version = lock_version + 1, updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
           WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}
           RETURNING ${COLUMNS}`.execute(tx)
      ).rows[0]!;
      await this.deps.audit.record(tx, ctx, {
        action: cancel ? 'visit_plan.cancelled' : 'visit_plan.reordered',
        entityType: 'visit_plan',
        entityId: id,
        after: { plannedSlot: row.planned_slot, status: row.status },
      });
      return toResource(row);
    });
  }

  async markVisited(
    ctx: RequestContext,
    id: string,
    version: number,
    input: MarkVisitedInput,
    idempotencyKey: string,
  ): Promise<{ plan: VisitPlanResource; isReplayed: boolean }> {
    this.deps.authz.requirePermission(ctx, 'activity.create');
    if (!this.deps.activityPort)
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Recording a visit is not available.');
    const activityPort = this.deps.activityPort;
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const result = await withIdempotency(
        tx,
        ctx,
        {
          key: idempotencyKey,
          method: 'POST',
          path: `/v1/visit-plans/${id}/visited`,
          body: { ...input, version },
        },
        async () => {
          const plan = await this.lockPlan(tx, ctx, id);
          VisitPlanService.assertVersion(plan, version);
          if (plan.status !== 'PLANNED') {
            throw AppError.of('INVALID_STATE', `A ${plan.status} visit cannot be marked visited.`, [
              { field: 'status', issue: 'NOT_PLANNED' },
            ]);
          }
          if (String(plan.visit_date).slice(0, 10) > istDate(ctx.now)) {
            throw AppError.of(
              'INVALID_STATE',
              'A visit planned for a later day cannot be marked visited yet.',
              [{ field: 'visitDate', issue: 'VISIT_NOT_DUE' }],
            );
          }
          const { activityId } = await activityPort.record(tx, ctx, {
            subjectType: plan.subject_type,
            subjectId: plan.subject_id,
            kind: 'VISIT',
            outcomeCode: null,
            occurredAt: ctx.now,
            note: input.note ?? null,
          });
          // A coordinate is kept only with the moment the RM agreed to share it (migration 0171, as 0142 for check-in). One sent
          // without consent is dropped here, so a client bug cannot stop a visit being recorded; the database would refuse it anyway.
          const located = input.locationConsent === true && input.location !== undefined;
          const row = (
            await sql<PlanRow>`
              UPDATE visit_plan
                 SET status = 'DONE', activity_id = ${activityId}, visited_at = ${ctx.now},
                     latitude = ${located ? input.location!.latitude : null}, longitude = ${located ? input.location!.longitude : null},
                     accuracy_m = ${located ? (input.location!.accuracyM ?? null) : null},
                     location_consent_at = ${input.locationConsent === true ? ctx.now : null},
                     lock_version = lock_version + 1, updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
               WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}
               RETURNING ${COLUMNS}`.execute(tx)
          ).rows[0]!;
          // The audit event says whether a location was kept, never where.
          await this.deps.audit.record(tx, ctx, {
            action: 'visit_plan.visited',
            entityType: 'visit_plan',
            entityId: id,
            after: { activityId, located },
          });
          return { status: 200, body: toResource(row) };
        },
      );
      return { plan: result.body as VisitPlanResource, isReplayed: result.replayed === true };
    });
  }

  async markMissed(
    ctx: RequestContext,
    id: string,
    version: number,
    input: MarkMissedInput,
  ): Promise<VisitPlanResource> {
    this.deps.authz.requirePermission(ctx, 'activity.create');
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const plan = await this.lockPlan(tx, ctx, id);
      VisitPlanService.assertVersion(plan, version);
      if (plan.status !== 'PLANNED') {
        throw AppError.of('INVALID_STATE', `A ${plan.status} visit cannot be marked missed.`, [
          { field: 'status', issue: 'NOT_PLANNED' },
        ]);
      }
      if (String(plan.visit_date).slice(0, 10) > istDate(ctx.now)) {
        throw AppError.of(
          'INVALID_STATE',
          'A visit planned for a later day cannot be marked missed yet; cancel it instead.',
          [{ field: 'visitDate', issue: 'VISIT_NOT_DUE' }],
        );
      }
      const row = (
        await sql<PlanRow>`
          UPDATE visit_plan
             SET status = 'MISSED', miss_reason = ${input.reason}, lock_version = lock_version + 1,
                 updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
           WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}
           RETURNING ${COLUMNS}`.execute(tx)
      ).rows[0]!;
      await this.deps.audit.record(tx, ctx, {
        action: 'visit_plan.missed',
        entityType: 'visit_plan',
        entityId: id,
        after: { automatic: false },
      });
      await raiseMissedVisitTask(tx, ctx, this.deps, row);
      return toResource(row);
    });
  }
}

/**
 * One follow-up task for a missed visit, owned by the RM, linked to the lead or application. The idempotency key makes it one task per
 * missed visit however the visit came to be missed (the RM marks it, or the day-end sweep does). No personal data goes in the title.
 */
export async function raiseMissedVisitTask(
  tx: Tx,
  ctx: RequestContext,
  deps: Pick<ApiDeps, 'taskPort'>,
  plan: Pick<PlanRow, 'id' | 'owner_user_id' | 'branch_id' | 'subject_type' | 'subject_id'>,
): Promise<boolean> {
  if (!deps.taskPort) return false;
  // A task needs an ACTIVE owner. A person who has left has no one to follow up for, and one failing insert must not stop the sweep.
  const owner = (
    await sql<{ status: string }>`
      SELECT status FROM app_user WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${plan.owner_user_id}`.execute(
      tx,
    )
  ).rows[0];
  if (owner?.status !== 'ACTIVE') return false;
  await deps.taskPort.createTask(tx, ctx, {
    type: 'FOLLOW_UP',
    title: 'Reschedule the missed field visit',
    owner: { userId: plan.owner_user_id },
    linked: { type: plan.subject_type, id: plan.subject_id, branchId: plan.branch_id },
    priority: 'MEDIUM',
    dueAt: new Date(ctx.now.getTime() + DAY_MS).toISOString(),
    idempotencyKey: `visit-missed:${plan.id}`,
  });
  return true;
}

export type { PlanRow as VisitPlanRow };
