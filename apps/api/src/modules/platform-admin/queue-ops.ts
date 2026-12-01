// SUB-ADM.04 background queues (owner: Dev 1). The real queues are the outbox relay and the job queue; their counts, pause
// flags and parked items come from the platform-realm functions and table of M-069. Dead letters carry no event payload,
// only which tenant, which item type, the error and the timing.
import {
  AppError,
  type DeadLetterItem,
  type JobQueueInfo,
  type RequestContext,
  type TxRunner,
} from '@dsa/contracts';
import { sql } from 'kysely';

type Row = Record<string, unknown>;

export interface QueueOps {
  overview(ctx: RequestContext): Promise<{ queues: JobQueueInfo[]; deadLetters: DeadLetterItem[] }>;
  setPaused(ctx: RequestContext, queue: string, paused: boolean, reason: string): Promise<void>;
  deadLetterAction(ctx: RequestContext, id: string, action: 'REPLAY' | 'DISCARD'): Promise<void>;
}

const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);

export class PgQueueOps implements QueueOps {
  constructor(private readonly txRunner: TxRunner) {}

  async overview(ctx: RequestContext): Promise<{ queues: JobQueueInfo[]; deadLetters: DeadLetterItem[] }> {
    return this.txRunner.withTenantTx(ctx, async (tx) => {
      const stats = await sql<Row>`SELECT * FROM app.platform_queue_stats()`.execute(tx);
      const flags = await sql<Row>`SELECT * FROM app.worker_queue_state`.execute(tx);
      const dead = await sql<Row>`SELECT * FROM app.platform_dead_letters(200)`.execute(tx);
      const flagOf = new Map(flags.rows.map((f) => [String(f.queue), f]));
      return {
        queues: stats.rows.map((r) => {
          const f = flagOf.get(String(r.queue));
          return {
            queue: String(r.queue),
            activeJobs: Number(r.active_jobs),
            failedJobs: Number(r.failed_jobs),
            delayedJobs: Number(r.delayed_jobs),
            completedJobs: Number(r.completed_jobs),
            paused: Boolean(f?.paused),
            pausedReason: (f?.paused_reason as string | null) ?? null,
            pausedAt: iso(f?.paused_at),
            pausedBy: (f?.paused_by as string | null) ?? null,
          };
        }),
        deadLetters: dead.rows.map((r) => ({
          id: String(r.id),
          queue: String(r.queue),
          originalJobId: String(r.id),
          payload: { tenantId: String(r.tenant_id), type: String(r.item_type) },
          errorReason: String(r.error_reason),
          failedAt: iso(r.failed_at)!,
          retryCount: Number(r.retry_count),
          status: r.status as DeadLetterItem['status'],
        })),
      };
    });
  }

  async setPaused(ctx: RequestContext, queue: string, paused: boolean, reason: string): Promise<void> {
    await this.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`
        UPDATE app.worker_queue_state
           SET paused = ${paused}, paused_reason = ${paused ? reason : null}, paused_at = ${paused ? ctx.now : null},
               paused_by = ${paused ? ctx.principal.id : null}, updated_at = now()
         WHERE queue = ${queue}
        RETURNING queue`.execute(tx);
      if (!r.rows[0]) throw AppError.of('NOT_FOUND', `Queue '${queue}' not found.`);
    });
  }

  async deadLetterAction(ctx: RequestContext, id: string, action: 'REPLAY' | 'DISCARD'): Promise<void> {
    await this.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`SELECT * FROM app.platform_dead_letter_action(${id}, ${action})`.execute(tx);
      if (!r.rows[0]) throw AppError.of('NOT_FOUND', `Dead letter record '${id}' not found.`);
    });
  }
}

/**
 * Unit-test double of the queue operations, with the same rules as PgQueueOps: the two real queues (outbox-relay and job-queue), parked
 * items that carry only a tenant and an item type, only unresolved items listed, and NOT_FOUND for an unknown queue or an item that is
 * not parked. P0-05: this replaces the invented sample queues the service used to hold in memory, so the unit tests run the same service
 * path as production. Invented names only (a synthetic tenant id and an event type). Not used by the running API.
 */
export class InMemoryQueueOps implements QueueOps {
  private readonly queues = new Map<string, JobQueueInfo>(
    [
      { queue: 'outbox-relay', failedJobs: 1 },
      { queue: 'job-queue', failedJobs: 1 },
    ].map(({ queue, failedJobs }) => [
      queue,
      {
        queue,
        activeJobs: 0,
        failedJobs,
        delayedJobs: 0,
        completedJobs: 0,
        paused: false,
        pausedReason: null,
        pausedAt: null,
        pausedBy: null,
      },
    ]),
  );
  private readonly parked = new Map<string, DeadLetterItem>(
    (
      [
        ['dl_unit_outbox_01', 'outbox-relay', 'lead.created'],
        ['dl_unit_job_01', 'job-queue', 'automation.step'],
      ] as const
    ).map(([id, queue, type]) => [
      id,
      {
        id,
        queue,
        originalJobId: id,
        payload: { tenantId: 'ten_demo_01', type },
        errorReason: 'The last attempt failed',
        failedAt: '2026-11-01T09:00:00.000Z',
        retryCount: 3,
        status: 'UNRESOLVED' as const,
      },
    ]),
  );

  async overview(): Promise<{ queues: JobQueueInfo[]; deadLetters: DeadLetterItem[] }> {
    return {
      queues: [...this.queues.values()].map((q) => ({ ...q })),
      deadLetters: [...this.parked.values()].filter((d) => d.status === 'UNRESOLVED').map((d) => ({ ...d })),
    };
  }

  async setPaused(ctx: RequestContext, queue: string, paused: boolean, reason: string): Promise<void> {
    const q = this.queues.get(queue);
    if (!q) throw AppError.of('NOT_FOUND', `Queue '${queue}' not found.`);
    q.paused = paused;
    q.pausedReason = paused ? reason : null;
    q.pausedAt = paused ? ctx.now.toISOString() : null;
    q.pausedBy = paused ? ctx.principal.id : null;
  }

  async deadLetterAction(_ctx: RequestContext, id: string, action: 'REPLAY' | 'DISCARD'): Promise<void> {
    const item = this.parked.get(id);
    if (!item || item.status !== 'UNRESOLVED') {
      throw AppError.of('NOT_FOUND', `Dead letter record '${id}' not found.`);
    }
    item.status = action === 'REPLAY' ? 'REPLAYED' : 'DISCARDED';
  }
}
