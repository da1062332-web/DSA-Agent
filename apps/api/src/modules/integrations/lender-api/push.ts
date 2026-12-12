// apps/api/src/modules/integrations/lender-api/push.ts — owner: Prathamesh (P4-11). Pushing a submitted case to a lender's partner API.
//   1. A person submits the case with the channel API (POST /v1/lender-cases/{id}/submission): the case is SUBMITTED and `lender_case.submitted` is
//      announced. This file's subscriber books ONE LENDER_API_PUSH job for it (a deterministic id, so a redelivered event books nothing more).
//   2. The job builds the ZIP of the FROZEN package (LenderPackPort: the same bytes the pack download streams, with its hash checks) and sends it
//      through LenderApiPort. The lender's reference is recorded on the case through LenderCaseApiPort; if the lender already says what state it is in,
//      that state is applied the same way a later status is.
// Failure handling, in the words of the job queue: a lender that does not answer, or is busy, throws, so the queue tries again (three attempts at
// 30, 60 and 90 seconds) and a job that still fails stays FAILED with its last error: that is the dead letter. A refusal that a retry cannot change
// (the lender rejects the case, the credential is refused, the package is not valid) is recorded once in the audit trail and finishes the job, and the
// connection shows "failed" as its last sync. Nothing is ever recorded as pushed that was not accepted.
import { createHash } from 'node:crypto';
import { AppError, type DomainEventEnvelope, type RequestContext, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import { globalJobQueue, type JobHandler } from '../../platform/job-queue';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import { lenderApiContext, safeLenderText } from './apply-update';

import { LENDER_API_PUSH_JOB } from './job-types';
import { ensurePollScheduled } from './poll';

export { LENDER_API_PUSH_JOB };

/** One job per case attempt: a push booked twice (the outbox is at-least-once) is one push. */
export const lenderApiPushJobId = (caseId: string, nonce = ''): string =>
  `job_lap_${createHash('sha256').update(`${caseId}:${nonce}`).digest('hex').slice(0, 32)}`;

/** The errors a retry cannot change: the package, the case or the request is wrong, not the network. */
const PERMANENT = new Set([
  'VALIDATION_ERROR',
  'INVALID_STATE',
  'NOT_FOUND',
  'CONTENT_HASH_MISMATCH',
  'FORBIDDEN',
]);

/** Books the push job for a case, once. Returns whether a job was booked. */
export async function bookPush(
  deps: ApiDeps,
  tx: Tx,
  tenantId: string,
  caseId: string,
  nonce = '',
  at = new Date(),
): Promise<boolean> {
  const jobId = lenderApiPushJobId(caseId, nonce);
  const exists = await sql<{ one: number }>`select 1 as one from job_queue where id = ${jobId}`.execute(tx);
  if (exists.rows.length > 0) return false;
  await globalJobQueue.enqueue(tx, jobId, tenantId, LENDER_API_PUSH_JOB, { caseId }, at);
  return true;
}

/** When a case is submitted by the API channel, books the job that pushes it. */
export function createLenderApiPushSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (ctx: RequestContext, event: DomainEventEnvelope) => {
    if (event.type !== 'lender_case.submitted') return;
    const data = event.data as { lenderCaseId?: unknown; channel?: unknown };
    if (data.channel !== 'API' || typeof data.lenderCaseId !== 'string') return;
    const caseId = data.lenderCaseId;
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await bookPush(deps, tx, ctx.principal.tenantId as string, caseId);
    });
  };
}

export function createLenderApiPushHandler(deps: ApiDeps): JobHandler {
  return async (tx, tenantId, payload) => {
    const caseId = typeof payload.caseId === 'string' ? payload.caseId : '';
    if (!caseId) return;
    const cases = deps.lenderCaseApiPort;
    const lenderApi = deps.lenderApiPort;
    const packs = deps.lenderPackPort;
    if (!cases || !lenderApi || !packs || !deps.applicationPort) {
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The banking partner API connector is not available.');
    }
    const ctx = lenderApiContext(tenantId, `lap_push_${caseId}`);
    const snapshot = await cases.findById(tx, caseId);
    // Only a submitted case is pushed: one that has moved on (withdrawn, already sanctioned by hand) is left alone.
    if (!snapshot || snapshot.status !== 'SUBMITTED' || snapshot.submissionChannel !== 'API') return;

    const audit = (action: string, after: Record<string, unknown>) =>
      deps.audit.record(tx, ctx, { action, entityType: 'LENDER_CASE', entityId: caseId, after });
    if (!(await lenderApi.isConfigured(tx, ctx, snapshot.lenderId))) {
      await audit('lender_api.push_skipped', { reason: 'NO_ACTIVE_CONNECTION' });
      return;
    }

    let pack: Awaited<ReturnType<typeof packs.buildPack>>;
    try {
      pack = await packs.buildPack(tx, ctx, caseId);
    } catch (err) {
      if (err instanceof AppError && PERMANENT.has(err.code)) {
        await audit('lender_api.push_failed', { reason: err.code, detail: err.details[0]?.issue ?? null });
        return;
      }
      throw err;
    }
    const summary = await deps.applicationPort.getApplicationSummary(tx, ctx, snapshot.applicationId);
    const outcome = await lenderApi.pushCase(tx, ctx, snapshot.lenderId, {
      caseReference: caseId,
      attemptNo: snapshot.attemptNo,
      productCategory: String(summary?.productCategory ?? 'OTHER'),
      packageSha256: createHash('sha256').update(pack.zip).digest('hex'),
      packageFileName: `${caseId}.zip`,
      packageZip: pack.zip,
      correlationId: ctx.correlationId,
    });

    if (outcome.kind === 'UNKNOWN') {
      // The lender may or may not have the case; the push is idempotent on the case reference, so trying again is safe.
      throw AppError.of(
        'DEPENDENCY_UNAVAILABLE',
        'The banking partner API did not answer. The push will be tried again.',
      );
    }
    if (outcome.kind === 'REFUSED') {
      if (outcome.reason === 'RATE_LIMITED') {
        throw AppError.of('RATE_LIMITED', 'The banking partner API is busy. The push will be tried again.');
      }
      await audit(
        outcome.reason === 'NO_ACTIVE_CONNECTION' ? 'lender_api.push_skipped' : 'lender_api.push_refused',
        {
          reason: outcome.reason,
          provider: outcome.provider,
        },
      );
      return;
    }

    // Accepted: the lender's reference goes on the case (the status stays SUBMITTED; the move to the same status is a legal no-op that writes the
    // history row and the reference). The lender's first status word comes with its next webhook, or the next poll.
    const moved = await cases.applyStatus(
      tx,
      ctx,
      caseId,
      {
        toStatus: 'SUBMITTED',
        reasonText:
          safeLenderText(`Accepted by the banking partner API (${outcome.provider})`) ?? 'Accepted by the banking partner API',
        lenderReference: outcome.reference,
      },
      snapshot.lockVersion,
    );
    await audit('lender_api.pushed', {
      provider: outcome.provider,
      lenderReference: outcome.reference,
      lockVersion: moved.lockVersion,
    });
    // The lender's later statuses come by webhook, with polling as the fallback: make sure the tenant's sweep is running.
    await ensurePollScheduled(deps, tx, tenantId);
  };
}
