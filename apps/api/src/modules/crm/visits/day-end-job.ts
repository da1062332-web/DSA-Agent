// apps/api/src/modules/crm/visits/day-end-job.ts — owner: Bhushan (task F-06). Day end for field visits: a visit still PLANNED once its day
// is over becomes MISSED and raises one follow-up task for its RM. The sweep for a date is booked when the first plan for that date is
// made (VisitPlanService.create), so the worker never enumerates tenants. Which plans to sweep comes from the job's date, not from the
// clock: a sweep that runs late, or twice, marks the same plans and raises the same tasks.
import type { RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import { raiseMissedVisitTask, type VisitPlanRow } from './service';

/** The reason a swept visit carries. Fixed text: nobody typed it, and it holds no personal data. */
export const DAY_END_MISS_REASON = 'Not visited by the end of the day';

function dayEndContext(tenantId: string): RequestContext {
  return {
    principal: {
      kind: 'SERVICE',
      id: 'SYSTEM:visit-day-end',
      tenantId,
      primaryBranchId: null,
      managedTeamMemberIds: [],
      queueIds: [],
      grants: [],
      authTime: null,
    },
    correlationId: 'visit_day_end',
    now: new Date(),
  };
}

/** Marks every PLANNED visit dated on or before `date` as MISSED and raises its follow-up task. Returns how many it marked. */
export async function sweepMissedVisits(
  tx: Tx,
  tenantId: string,
  date: string,
  deps: Pick<ApiDeps, 'taskPort' | 'audit'>,
): Promise<{ missed: number; tasksRaised: number }> {
  const ctx = dayEndContext(tenantId);
  const rows = (
    await sql<VisitPlanRow>`
      UPDATE visit_plan
         SET status = 'MISSED', miss_reason = ${DAY_END_MISS_REASON}, lock_version = lock_version + 1,
             updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
       WHERE tenant_id = ${tenantId} AND status = 'PLANNED' AND visit_date <= ${date}::date
       RETURNING id, owner_user_id, branch_id, subject_type, subject_id`.execute(tx)
  ).rows;
  let tasksRaised = 0;
  for (const plan of rows) {
    await deps.audit.record(tx, ctx, {
      action: 'visit_plan.missed',
      entityType: 'visit_plan',
      entityId: plan.id,
      after: { automatic: true },
    });
    if (await raiseMissedVisitTask(tx, ctx, deps, plan)) tasksRaised++;
  }
  return { missed: rows.length, tasksRaised };
}

/** The job-queue handler. */
export function createVisitDayEndJobHandler(
  deps: Pick<ApiDeps, 'taskPort' | 'audit'>,
): (tx: Tx, tenantId: string, payload: Record<string, unknown>) => Promise<void> {
  return async (tx, tenantId, payload) => {
    const date =
      typeof payload.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.date) ? payload.date : null;
    if (!date) throw new Error('Visit day-end job needs a date (YYYY-MM-DD).');
    await sweepMissedVisits(tx, tenantId, date, deps);
  };
}
