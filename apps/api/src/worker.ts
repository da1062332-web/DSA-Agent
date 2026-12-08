// Dedicated background worker process (owner: Dev 1). Runs outbox relay, platform jobs and storage cleanup.
import {
  BANK_ANALYSIS_POLL_JOB,
  createBankAnalysisPollHandler,
} from './modules/origination/applications/bank-analyses';
import { AA_FETCH_JOB, createAaFetchHandler } from './modules/origination/applications/aa-consents';
import dns from 'node:dns';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on environments where setDefaultResultOrder is unavailable
}

import { pino } from 'pino';
import { loadConfig, scrubProvisioningSecrets, type ApiConfig } from './config';
import { redactSecrets, registerDatabaseUrl, registerSecrets } from './http/redact';
import { createDb } from './kernel-min/db';
import { checkDatabase } from './startup-check';
import { createTxRunner } from './kernel-min/tx-runner';
import { OutboxRelay } from './modules/platform/outbox-relay';
import { createWebhookDeliveryHandler, WEBHOOK_DELIVERY_JOB } from './modules/partner-api/webhooks';
import { createUserTransferHandler, USER_TRANSFER_JOB } from './modules/platform/user-lifecycle';
import { startBackgroundWorker } from './modules/platform/worker';
import { createOutboxSubscribers, createProductionDeps } from './wiring';
import {
  FallbackSignatureFileScanner,
  documentBackendsFromConfig,
} from './modules/origination/applications/document-backends';
import {} from './modules/origination/applications/documents';
import { globalJobQueue } from './modules/platform/job-queue';
import { STAGE_MESSAGE_JOB, createStageMessageJobHandler } from './modules/crm/messaging/stage-messages';
import { DRIP_STEP_JOB, createDripStepJobHandler } from './modules/crm/messaging/drip-engine';
import {
  DOCUMENT_EXTRACT_JOB,
  createExtractionJobHandler,
} from './modules/origination/document-jobs/extraction-jobs';
import { LENDER_API_PUSH_JOB, createLenderApiPushHandler } from './modules/integrations/lender-api/push';
import { LENDER_API_SWEEP_JOB, createLenderApiSweepHandler } from './modules/integrations/lender-api/poll';
import { FRAUD_CHECK_JOB, createFraudCheckHandler } from './modules/integrations/fraud/jobs';
import { REPORT_SCHEDULE_JOB, createReportScheduleJobHandler } from './modules/reporting/mis/schedule';
import {
  LENDER_CASE_STALENESS_JOB,
  createStalenessJobHandler,
} from './modules/origination/lender-cases/staleness-job';
import { SUPPORT_SLA_JOB, createSupportSlaJobHandler } from './modules/support/sla-job'; // P4-12 (Dipanshu)
import { VISIT_DAY_END_JOB } from './modules/crm/visits/service';
import { createVisitDayEndJobHandler } from './modules/crm/visits/day-end-job'; // F-06 (Bhushan)
import {
  EMPANELMENT_EXPIRY_JOB,
  createEmpanelmentExpiryJobHandler,
} from './modules/origination/catalogue/empanelment-expiry'; // F-03 (Dipanshu)
import { FEEDBACK_REQUEST_JOB, createFeedbackJobHandler } from './modules/crm/feedback/jobs'; // F-07
import { createAutoReviewHandler } from './modules/origination/applications/auto-review';
import { AUTO_REVIEW_JOB } from './modules/origination/applications/auto-review-rules';

// Remove provisioning secrets from memory
scrubProvisioningSecrets();

let config: ApiConfig;
try {
  config = loadConfig();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

registerDatabaseUrl(config.DATABASE_URL);
registerSecrets([config.SUPABASE_JWT_SECRET, config.APP_SIGNING_SECRET, config.BYPASS_JWT_SECRET]);

const logger = pino({
  level: config.LOG_LEVEL,
  ...(config.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
        },
      }
    : {}),
});

logger.info(`Starting dedicated background worker (${config.NODE_ENV})...`);

const db = createDb(config.DATABASE_URL);
const txRunner = createTxRunner(db);
const signingSecret = config.APP_SIGNING_SECRET ?? config.SUPABASE_JWT_SECRET;
const documentBackends = documentBackendsFromConfig(config);
let documentScanner = documentBackends.documentScanner;
if (!documentScanner && (config.NODE_ENV !== 'production' || config.ALLOW_INSECURE_UPLOADS)) {
  documentScanner = new FallbackSignatureFileScanner();
}

const deps = createProductionDeps(txRunner, {
  documentLinkSecret: signingSecret,
  ...documentBackends,
  documentScanner,
});
globalJobQueue.registerHandler(USER_TRANSFER_JOB, createUserTransferHandler(deps));
globalJobQueue.registerHandler(WEBHOOK_DELIVERY_JOB, createWebhookDeliveryHandler(deps));
globalJobQueue.registerHandler(BANK_ANALYSIS_POLL_JOB, createBankAnalysisPollHandler(deps)); // P4-15
globalJobQueue.registerHandler(AA_FETCH_JOB, createAaFetchHandler(deps)); // F-08: the one fetch of an approved AA consent
// P1-07: the daily sweep for lender cases nobody has heard about in a week. The handler books its own next run, so
// registering it here is all the worker does; the first run is booked by the first lender status import that
// commits for a tenant (ensureStalenessJobScheduled), which keeps the worker out of enumerating tenants.
globalJobQueue.registerHandler(LENDER_CASE_STALENESS_JOB, createStalenessJobHandler(deps));
// F-06 (Bhushan): marks a day's unvisited field visits MISSED and raises one follow-up task each; booked when a plan for the date is made.
globalJobQueue.registerHandler(VISIT_DAY_END_JOB, createVisitDayEndJobHandler(deps));
// F-03 (Dipanshu): nightly, per tenant: marks lender agreements past their end date EXPIRED and reminds the owner 60, 30 and 7 days before;
// booked when an agreement with an end date is added or edited (and once by migration 0126), and books its own next run.
globalJobQueue.registerHandler(EMPANELMENT_EXPIRY_JOB, createEmpanelmentExpiryJobHandler(deps));
// F-07: sends the customer feedback link a set number of days after the loan is disbursed (booked by the feedback subscriber).
globalJobQueue.registerHandler(FEEDBACK_REQUEST_JOB, createFeedbackJobHandler(deps));
// P4-08: one stage message (SMS, email or WhatsApp) for one event; the handler sends it through the guarded messaging service.
globalJobQueue.registerHandler(STAGE_MESSAGE_JOB, createStageMessageJobHandler(deps));
// P4-08: one step of one drip enrolment; it re-checks every stop condition before it sends.
globalJobQueue.registerHandler(DRIP_STEP_JOB, createDripStepJobHandler(deps));
// P4-07: reads one clean PAN card or bank statement and keeps only its masked fields; a tenant with no text-reading connection is skipped.
globalJobQueue.registerHandler(DOCUMENT_EXTRACT_JOB, createExtractionJobHandler(deps));
// P4-11: pushes one submitted case to the lender's partner API; a lender that does not answer is tried again, and a job that keeps failing stays FAILED.
globalJobQueue.registerHandler(LENDER_API_PUSH_JOB, createLenderApiPushHandler(deps));
// P4-11: asks each active lender about its open cases (the fallback to its webhook), a page at a time, and books its own next run.
globalJobQueue.registerHandler(LENDER_API_SWEEP_JOB, createLenderApiSweepHandler(deps));
// P4-16: checks one application for fraud and risk (the internal checks, the fraud vendor when connected, the hold on HIGH); a vendor that did not answer books one more attempt.
globalJobQueue.registerHandler(FRAUD_CHECK_JOB, createFraudCheckHandler(deps));
// P4-05 (Bhushan): emails one scheduled MIS report (CSV attached) and books the schedule's next delivery.
globalJobQueue.registerHandler(REPORT_SCHEDULE_JOB, createReportScheduleJobHandler(deps));
// P4-12 (Dipanshu): marks support tickets past their due time and raises each breach once (a task or an alert); booked for the
// earliest due time by ticket create and re-prioritise, and books its own next run the same way.
globalJobQueue.registerHandler(SUPPORT_SLA_JOB, createSupportSlaJobHandler(deps));
// Automatic credit review (migration 0155): checks a file at Credit review and marks it ready when every check passes.
globalJobQueue.registerHandler(AUTO_REVIEW_JOB, createAutoReviewHandler(deps));

void checkDatabase(db, config.DATABASE_URL).then((status) => {
  if (!status.connected) {
    logger.error(`Database NOT connected (${status.host}): ${redactSecrets(status.reason)}`);
    return;
  }
  logger.info(`Database connected for background worker: ${status.database} on ${status.host}`);
});

const formatWorkerError = (err: unknown): string => {
  if (err instanceof Error) return err.message || err.name || 'Error';
  if (typeof err === 'object' && err !== null) {
    return (err as any).message || (err as any).error || JSON.stringify(err);
  }
  return String(err || 'unknown');
};

const worker = startBackgroundWorker({
  txRunner,
  outboxRelay: new OutboxRelay({ txRunner, subscribers: createOutboxSubscribers(deps) }),
  onWarning: (message) => logger.warn(`Background worker: ${message}`),
  onError: (stage, err) =>
    logger.error({ stage, error: redactSecrets(formatWorkerError(err)) }, 'background worker tick failed'),
});

logger.info('Dedicated background worker is running (interval: 2 seconds)');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'worker shutting down cleanly');
    worker.stop();
    void db.destroy().finally(() => {
      logger.info('worker process exited');
      process.exit(0);
    });
  });
}
