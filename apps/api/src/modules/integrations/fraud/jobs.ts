// apps/api/src/modules/integrations/fraud/jobs.ts — owner: Prathamesh (P4-16). The fraud check that runs by itself, before a file can go to a bank.
//   1. When an application reaches UNDER_REVIEW or READY_FOR_SUBMISSION (`application.state_changed`), this file's subscriber books ONE FRAUD_CHECK job for
//      that event (a deterministic id, so a redelivered event books nothing more).
//   2. The job runs the check as the service identity (runFraudCheck): the internal checks, the fraud vendor when one is connected, and the hold when the
//      result is HIGH.
//   3. A vendor that is connected and did not answer is recorded by that check (never a pass), and when trying again can help (a timeout, a busy vendor)
//      the job books ONE more attempt a little later, up to three attempts. Each attempt is a check of its own in the history, with the trigger RETRY.
// A person can run the check at any time (POST /v1/applications/{id}/fraud-checks); it does not wait for a stage.
import { createHash } from 'node:crypto';
import { AppError, type DomainEventEnvelope, type RequestContext, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import { globalJobQueue, type JobHandler } from '../../platform/job-queue';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import type { ApiDeps } from '../../types';
import { fraudContext, fraudDeps, runFraudCheck } from './service';

export const FRAUD_CHECK_JOB = 'FRAUD_CHECK';
/** The stages at which an application is checked on its own: the first review of the file, and the last look before a lender sees it. */
export const FRAUD_CHECK_STAGES: ReadonlySet<string> = new Set(['UNDER_REVIEW', 'READY_FOR_SUBMISSION']);
export const FRAUD_MAX_ATTEMPTS = 3;
/** Minutes before the next attempt after attempt n (index n - 1): five, then fifteen. */
const RETRY_DELAY_MINUTES = [5, 15] as const;

/** One job per application, event and attempt: a check booked twice (the outbox is at-least-once) is one check. */
export const fraudJobId = (applicationId: string, nonce: string, attempt: number): string =>
  `job_frd_${createHash('sha256').update(`${applicationId}:${nonce}:${attempt}`).digest('hex').slice(0, 32)}`;

/** Books the check job of one attempt, once. Returns whether a job was booked. */
export async function bookFraudCheck(
  tx: Tx,
  tenantId: string,
  applicationId: string,
  nonce: string,
  attempt = 1,
  at = new Date(),
): Promise<boolean> {
  const jobId = fraudJobId(applicationId, nonce, attempt);
  const exists = await sql<{ one: number }>`select 1 as one from job_queue where id = ${jobId}`.execute(tx);
  if (exists.rows.length > 0) return false;
  await globalJobQueue.enqueue(tx, jobId, tenantId, FRAUD_CHECK_JOB, { applicationId, nonce, attempt }, at);
  return true;
}

/** When an application reaches a stage that is checked, books the job that checks it. */
export function createFraudStageSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (ctx: RequestContext, event: DomainEventEnvelope) => {
    if (event.type !== 'application.state_changed') return;
    const data = event.data as { applicationId?: unknown; to?: unknown };
    if (
      typeof data.applicationId !== 'string' ||
      typeof data.to !== 'string' ||
      !FRAUD_CHECK_STAGES.has(data.to)
    )
      return;
    const applicationId = data.applicationId;
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await bookFraudCheck(tx, ctx.principal.tenantId as string, applicationId, event.id);
    });
  };
}

export function createFraudCheckHandler(deps: ApiDeps): JobHandler {
  return async (tx, tenantId, payload) => {
    const applicationId = typeof payload.applicationId === 'string' ? payload.applicationId : '';
    if (!applicationId) return;
    const nonce = typeof payload.nonce === 'string' ? payload.nonce : '';
    const attempt = Number.isInteger(payload.attempt) ? Number(payload.attempt) : 1;
    const service = fraudDeps(deps);
    const ctx = fraudContext(tenantId, `frd_${applicationId}_${attempt}`);
    let outcome;
    try {
      outcome = await runFraudCheck(service, tx, ctx, {
        applicationId,
        trigger: attempt > 1 ? 'RETRY' : 'STAGE',
      });
    } catch (err) {
      // An application that is gone (or never was) has nothing to check; any other failure is the queue's to retry.
      if (err instanceof AppError && err.code === 'NOT_FOUND') return;
      throw err;
    }
    if (outcome.retryVendor && attempt < FRAUD_MAX_ATTEMPTS) {
      const delay = RETRY_DELAY_MINUTES[Math.min(attempt, RETRY_DELAY_MINUTES.length) - 1] ?? 15;
      await bookFraudCheck(
        tx,
        tenantId,
        applicationId,
        nonce,
        attempt + 1,
        new Date(ctx.now.getTime() + delay * 60_000),
      );
    }
  };
}
