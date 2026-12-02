// apps/api/src/modules/integrations/lender-api/poll.ts — owner: Prathamesh (P4-11). Polling is the fallback for a lender whose webhook does not arrive:
// one LENDER_API_SWEEP job per tenant asks each active lender about its open cases, a page at a time, and moves a case only when the lender says it is
// somewhere else (applyLenderUpdate: the same status map, the same case service, the same refusals as the webhook).
//   * The sweep is a chain: each run books the next one, `pollIntervalMinutes` later (the shortest among the tenant's active connections; default 60).
//     It is armed when a connection is switched on and when a case is pushed, and it ends by itself when no connection is active.
//   * A page is at most 25 cases per lender per run, walked in id order with a cursor carried in the job, so a long list is covered over several runs and
//     no lender is asked about hundreds of cases at once.
//   * A lender that does not answer, or is busy, ends that lender's page for this run (the cursor stays where it was); the next run tries again.
//   * Dead letters: a push job that failed all its attempts stays FAILED in the job queue. The sweep says so once, in the audit trail, and marks the
//     connection's last sync as failed, so it is seen without anyone opening the queue.
import type { RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import { globalJobQueue, type JobHandler } from '../../platform/job-queue';
import { applyLenderUpdate, lenderApiContext } from './apply-update';
import { findLenderConnectionById, recordSync } from './connection-store';
import { LENDER_API_PUSH_JOB, LENDER_API_SWEEP_JOB } from './job-types';

export { LENDER_API_SWEEP_JOB };
export const SWEEP_PAGE = 25;
const DEFAULT_INTERVAL_MINUTES = 60;

/** A sweep that is waiting, or may be retried: the chain is alive. */
async function liveSweeps(tx: Tx, tenantId: string): Promise<number> {
  const r = await sql<{ n: number }>`
    select count(*)::int as n from job_queue
     where tenant_id = ${tenantId} and job_type = ${LENDER_API_SWEEP_JOB}
       and (status = 'PENDING' or (status = 'FAILED' and attempts < max_attempts))`.execute(tx);
  return r.rows[0]!.n;
}

/** Arms the tenant's sweep unless one is already waiting (or running: a running sweep books its own successor). Returns whether one was booked. */
export async function ensurePollScheduled(
  deps: ApiDeps,
  tx: Tx,
  tenantId: string,
  delayMinutes = 1,
  now = new Date(),
): Promise<boolean> {
  if ((await liveSweeps(tx, tenantId)) > 0) return false;
  const running = await sql<{ n: number }>`
    select count(*)::int as n from job_queue where tenant_id = ${tenantId} and job_type = ${LENDER_API_SWEEP_JOB} and status = 'RUNNING'`.execute(
    tx,
  );
  if (running.rows[0]!.n > 0) return false;
  await globalJobQueue.enqueue(
    tx,
    deps.ids.next('job'),
    tenantId,
    LENDER_API_SWEEP_JOB,
    { cursors: {} },
    new Date(now.getTime() + delayMinutes * 60_000),
  );
  return true;
}

async function auditOnce(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  action: string,
  entityId: string,
  after: Record<string, unknown>,
  key: string,
): Promise<boolean> {
  const seen = await sql<{ n: number }>`
    select count(*)::int as n from audit_event
     where tenant_id = ${ctx.principal.tenantId} and action = ${action} and entity_id = ${entityId} and after->>'key' = ${key}`.execute(
    tx,
  );
  if (seen.rows[0]!.n > 0) return false;
  await deps.audit.record(tx, ctx, { action, entityType: 'LENDER_CASE', entityId, after: { ...after, key } });
  return true;
}

export function createLenderApiSweepHandler(deps: ApiDeps): JobHandler {
  return async (tx, tenantId, payload) => {
    const cases = deps.lenderCaseApiPort;
    const lenderApi = deps.lenderApiPort;
    if (!cases || !lenderApi) return;
    const ctx = lenderApiContext(tenantId, `las_${Date.now().toString(36)}`);
    const cursors = (payload.cursors ?? {}) as Record<string, string | null>;
    const nextCursors: Record<string, string | null> = {};
    const active = await lenderApi.listActive(tx, ctx);

    for (const c of active) {
      const connection = await findLenderConnectionById(tx, tenantId, c.connectionId);
      if (!connection) continue;
      const after = cursors[c.connectionId] ?? null;
      const page = await cases.listPollable(tx, c.lenderId, { afterId: after, limit: SWEEP_PAGE });
      let cursor = after;
      let stopped = false;
      for (const snap of page) {
        const out = await lenderApi.fetchStatus(
          tx,
          ctx,
          c.lenderId,
          snap.lenderReference!,
          ctx.correlationId,
        );
        if (out.kind === 'FOUND') {
          await applyLenderUpdate(deps, tx, ctx, {
            connection,
            lenderReference: snap.lenderReference!,
            lenderStatus: out.status.lenderStatus,
            reasonText: out.status.reasonText,
            query: out.status.query,
            via: 'POLL',
          });
        } else if (out.kind === 'NOT_FOUND') {
          // The lender has no such case: said once per case, so a sweep every hour does not fill the trail.
          await auditOnce(
            deps,
            tx,
            ctx,
            'lender_api.reference_not_found',
            snap.id,
            { connectionId: c.connectionId },
            snap.lenderReference!,
          );
        } else {
          // Busy, unreachable or refused: the rest of this lender's page waits for the next run.
          stopped = true;
          break;
        }
        cursor = snap.id;
      }
      // A page that was not full ended the list: start from the top next time.
      nextCursors[c.connectionId] = !stopped && page.length < SWEEP_PAGE ? null : cursor;
    }

    await recordDeadLetters(
      deps,
      tx,
      ctx,
      active.map((a) => a.lenderId),
    );

    if (active.length === 0) return; // nothing to ask: the chain ends, and a switched-on connection or a push arms it again
    if ((await liveSweeps(tx, tenantId)) === 0) {
      const minutes = Math.min(...active.map((a) => a.pollIntervalMinutes), DEFAULT_INTERVAL_MINUTES * 24);
      await globalJobQueue.enqueue(
        tx,
        deps.ids.next('job'),
        tenantId,
        LENDER_API_SWEEP_JOB,
        { cursors: nextCursors },
        new Date(ctx.now.getTime() + minutes * 60_000),
      );
    }
  };
}

/** A push that failed all its attempts is said once in the audit trail and shows on its lender's connection as a failed sync. */
async function recordDeadLetters(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  lenderIds: string[],
): Promise<void> {
  if (lenderIds.length === 0) return;
  const tenantId = ctx.principal.tenantId as string;
  const dead = await sql<{ id: string; case_id: string | null; last_error: string | null }>`
    select id, payload->>'caseId' as case_id, last_error from job_queue
     where tenant_id = ${tenantId} and job_type = ${LENDER_API_PUSH_JOB} and status = 'FAILED' and attempts >= max_attempts`.execute(
    tx,
  );
  for (const job of dead.rows) {
    if (!job.case_id) continue;
    const snapshot = await deps.lenderCaseApiPort!.findById(tx, job.case_id);
    if (!snapshot || !lenderIds.includes(snapshot.lenderId)) continue;
    const first = await auditOnce(
      deps,
      tx,
      ctx,
      'lender_api.push_dead_lettered',
      job.case_id,
      { jobId: job.id, lastError: (job.last_error ?? '').slice(0, 200) },
      job.id,
    );
    // Only the first time: a later sweep must not paint over what the connection has done since.
    if (!first) continue;
    const conn = await sql<{ id: string }>`
      select id from lender_api_connection where tenant_id = ${tenantId} and lender_id = ${snapshot.lenderId} and active order by updated_at desc limit 1`.execute(
      tx,
    );
    if (conn.rows[0]) await recordSync(tx, tenantId, conn.rows[0].id, 'FAILED', ctx.now);
  }
}
