// apps/api/src/modules/crm/feedback/jobs.ts — owner: Prathamesh (task F-07; built by Bhushan). The outbox subscriber that books a feedback
// request when an application is fully disbursed, and the FEEDBACK_REQUEST job that sends it.
import type { ApiDeps } from '../../types';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import type { JobHandler } from '../../platform/job-queue';
import { createAutomatedSender } from '../messaging/sender-factory';
import { disbursedApplicationOf, runFeedbackJob, scheduleFeedback } from './service';

export { FEEDBACK_REQUEST_JOB } from './service';

/** Books one request per disbursed application, for a tenant that has switched feedback on. */
export function createFeedbackSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (ctx, event) => {
    const applicationId = disbursedApplicationOf(event);
    if (!applicationId) return;
    await deps.txRunner.withTenantTx(ctx, (tx) =>
      scheduleFeedback(deps, tx, ctx.principal.tenantId, applicationId, ctx.now),
    );
  };
}

export function createFeedbackJobHandler(deps: ApiDeps): JobHandler {
  const sender = createAutomatedSender(deps);
  return async (tx, tenantId, raw) => {
    if (typeof raw.requestId !== 'string') return; // not a job this module booked
    await runFeedbackJob(
      deps,
      sender,
      tx,
      tenantId,
      { requestId: raw.requestId, reschedules: typeof raw.reschedules === 'number' ? raw.reschedules : 0 },
      new Date(),
    );
  };
}
