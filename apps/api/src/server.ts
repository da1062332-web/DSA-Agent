// Process entry point (owner: Dev 1). The dependencies come from wiring.ts, the same function the database test harnesses use.
import {
  BANK_ANALYSIS_POLL_JOB,
  createBankAnalysisPollHandler,
} from './modules/origination/applications/bank-analyses';
import { AA_FETCH_JOB, createAaFetchHandler } from './modules/origination/applications/aa-consents';
import dns from 'node:dns';

// Ensure IPv4 is resolved first on dual-stack networks (prevents ENOTFOUND on Windows with pooler.supabase.com)
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on environments where setDefaultResultOrder is unavailable
}

import { createPrincipalResolver, createTokenVerifier } from '@dsa/kernel';
import { pino } from 'pino';
import { createApp } from './app';
import { loadConfig, scrubProvisioningSecrets, takeAccountProvisioningKey, type ApiConfig } from './config';
import { createSupabaseAccountProvisioner } from './accounts/supabase-accounts';
import { resolveTestAuth } from './test-auth';
import { redactSecrets, registerDatabaseUrl, registerSecrets } from './http/redact';
import { createSessionChecker } from './http/session-check';
import { supabaseAuth } from './http/supabase-auth';
import { createDb } from './kernel-min/db';
import { checkDatabase } from './startup-check';
import { documentScannerBootProblem } from './document-guard';
import { createTxRunner } from './kernel-min/tx-runner';
import { OutboxRelay } from './modules/platform/outbox-relay';
import { createWebhookDeliveryHandler, WEBHOOK_DELIVERY_JOB } from './modules/partner-api/webhooks';
import {
  createInvitationAcceptedAudit,
  createUserTransferHandler,
  USER_TRANSFER_JOB,
} from './modules/platform/user-lifecycle';
import { startBackgroundWorker } from './modules/platform/worker';
import { createOutboxSubscribers, createProductionDeps } from './wiring';
import {
  FallbackSignatureFileScanner,
  documentBackendsFromConfig,
} from './modules/origination/applications/document-backends';
import {} from './modules/origination/applications/documents';
import { createAutoReviewHandler } from './modules/origination/applications/auto-review';
import { AUTO_REVIEW_JOB } from './modules/origination/applications/auto-review-rules';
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
import { SUPPORT_SLA_JOB, createSupportSlaJobHandler } from './modules/support/sla-job'; // P4-12 (Dipanshu)
import {
  LENDER_CASE_STALENESS_JOB,
  createStalenessJobHandler,
} from './modules/origination/lender-cases/staleness-job';
import { VISIT_DAY_END_JOB } from './modules/crm/visits/service';
import { FEEDBACK_REQUEST_JOB, createFeedbackJobHandler } from './modules/crm/feedback/jobs'; // F-07
import { createVisitDayEndJobHandler } from './modules/crm/visits/day-end-job'; // F-06 (Bhushan)
import {
  EMPANELMENT_EXPIRY_JOB,
  createEmpanelmentExpiryJobHandler,
} from './modules/origination/catalogue/empanelment-expiry'; // F-03 (Dipanshu)
import { REPORT_SCHEDULE_JOB, createReportScheduleJobHandler } from './modules/reporting/mis/schedule';

// The HTTP API never holds the service-role key (ADR-SB-02, Architecture B): only the provisioning worker does. It is removed from this
// process before anything else reads the environment.
// Exception (owner decision 2026-12-10): with ACCOUNT_PROVISIONING=TEMP_PASSWORD the key is kept in memory for the account provisioner.
const accountProvisioningKey = takeAccountProvisioningKey();
const scrubbedSecrets = scrubProvisioningSecrets();

let config: ApiConfig;
try {
  config = loadConfig();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

// Secrets the process must never print. A driver message can carry the connection string, and a stack trace repeats the message.
registerDatabaseUrl(config.DATABASE_URL);
registerSecrets([
  config.SUPABASE_JWT_SECRET,
  config.APP_SIGNING_SECRET,
  config.BYPASS_JWT_SECRET,
  config.ENCRYPTION_KEY,
  config.HMAC_SECRET,
  config.MOBILE_HMAC_SECRET,
  config.REC_HMAC_SALT,
  config.DOCUMENT_UPLOAD_SESSION_SECRET,
]);

// Development prints one readable line per message; other environments keep JSON for the log collector.
const logger = pino({
  level: config.LOG_LEVEL,
  ...(config.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'HH:MM:ss',
            ignore: 'pid,hostname,req,res,responseTime',
            singleLine: true,
          },
        },
      }
    : {}),
});
if (config.DISABLE_MFA) logger.warn('DISABLE_MFA is on: MFA is skipped. This is for local development only.');
if (!config.SUPABASE_MFA_ENABLED)
  logger.warn(
    'SUPABASE_MFA_ENABLED=false: no second factor is required. Set this only while authenticator sign-in is off in the Supabase project.',
  );
// Test login is on only when every check in test-auth.ts passes. resolveTestAuth throws rather than offer a bypass for an unsafe setup.
const testAuth = resolveTestAuth(config);
if (testAuth) {
  logger.warn(
    'TEST_AUTH_ENABLED is on: test login with a fixed one-time code is available. Local development and automated tests only.',
  );
}
const db = createDb(config.DATABASE_URL);
const txRunner = createTxRunner(db);
// Signed document links and archive encryption use keys derived from the deployment's JWT secret.
const signingSecret = config.APP_SIGNING_SECRET ?? config.SUPABASE_JWT_SECRET;
if (!signingSecret) {
  logger.warn(
    'APP_SIGNING_SECRET is not set: document links work only until this API restarts, and webhook subscriptions are refused. Set it in apps/api/.env.',
  );
}
if (scrubbedSecrets.length > 0 && !accountProvisioningKey) {
  logger.warn(
    `${scrubbedSecrets.join(', ')} was set in the API environment and has been removed from this process: the API never uses it. Keep it only in the provisioning worker's environment (apps/api/.env.provisioning).`,
  );
}
if (config.IDENTITY_EMAIL_FALLBACK) {
  logger.info(
    'IDENTITY_EMAIL_FALLBACK is on: a token not bound to any user may still match a user by e-mail (see tools/identity-binding.ts).',
  );
}
// Document files (AUD-013): an S3-compatible bucket and clamd when configured, else local disk and the signature check only.
const documentBackends = documentBackendsFromConfig(config);
let documentScanner = documentBackends.documentScanner;
if (!documentScanner) {
  if (config.NODE_ENV !== 'production' || config.ALLOW_INSECURE_UPLOADS) {
    documentScanner = new FallbackSignatureFileScanner();
    logger.warn('CLAMAV_ADDRESS is not set: using fallback file-signature scanner for document uploads.');
  } else {
    logger.warn(
      'CLAMAV_ADDRESS is not set: document uploads will be refused until a malware scanner is configured.',
    );
  }
}
if (config.NODE_ENV === 'production' && config.DOCUMENT_STORE === 'local') {
  logger.warn(
    'DOCUMENT_STORE is local: document files are on this machine only and are lost on a redeploy. Set DOCUMENT_STORE=s3.',
  );
}
// P4-07: in production the malware scanner must answer before the API starts (config.ts has already required it and a bucket).
const scannerProblem = await documentScannerBootProblem(config);
if (scannerProblem) {
  logger.fatal(scannerProblem);
  process.exit(1);
}
// Staff invitations are recorded here and sent by the provisioning worker (tools/provisioning-worker.ts), a separate process.
const deps = createProductionDeps(txRunner, {
  documentLinkSecret: signingSecret,
  ...documentBackends,
  documentScanner,
});
// New tenants and staff get a random temporary password instead of an e-mail invitation when this is on (accounts/port.ts).
if (accountProvisioningKey) {
  deps.accounts = createSupabaseAccountProvisioner({
    supabaseUrl: config.SUPABASE_URL,
    serviceRoleKey: accountProvisioningKey,
  });
  logger.info('Temporary-password accounts are on (ACCOUNT_PROVISIONING=TEMP_PASSWORD).');
}
globalJobQueue.registerHandler(USER_TRANSFER_JOB, createUserTransferHandler(deps));
globalJobQueue.registerHandler(WEBHOOK_DELIVERY_JOB, createWebhookDeliveryHandler(deps));
globalJobQueue.registerHandler(BANK_ANALYSIS_POLL_JOB, createBankAnalysisPollHandler(deps)); // P4-15
globalJobQueue.registerHandler(AA_FETCH_JOB, createAaFetchHandler(deps)); // F-08: the one fetch of an approved AA consent
// Automatic credit review (migration 0155): checks a file at Credit review and marks it ready when every check passes.
globalJobQueue.registerHandler(AUTO_REVIEW_JOB, createAutoReviewHandler(deps));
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
// P4-12: marks support tickets past their due time and raises each breach once; without it a single-instance API fails the job.
globalJobQueue.registerHandler(SUPPORT_SLA_JOB, createSupportSlaJobHandler(deps));
// P1-07: the daily sweep for lender cases nobody has heard about in a week; it books its own next run.
globalJobQueue.registerHandler(LENDER_CASE_STALENESS_JOB, createStalenessJobHandler(deps));
// F-06 (Bhushan): marks a day's unvisited field visits MISSED and raises one follow-up task each; booked when a plan for the date is made.
globalJobQueue.registerHandler(VISIT_DAY_END_JOB, createVisitDayEndJobHandler(deps));
// F-03 (Dipanshu): nightly, per tenant: marks lender agreements past their end date EXPIRED and reminds the owner 60, 30 and 7 days before;
// booked when an agreement with an end date is added or edited (and once by migration 0126), and books its own next run.
globalJobQueue.registerHandler(EMPANELMENT_EXPIRY_JOB, createEmpanelmentExpiryJobHandler(deps));
// F-07: sends the customer feedback link a set number of days after the loan is disbursed.
globalJobQueue.registerHandler(FEEDBACK_REQUEST_JOB, createFeedbackJobHandler(deps));
// P4-05 (Bhushan): emails one scheduled MIS report (CSV attached) and books the schedule's next delivery.
globalJobQueue.registerHandler(REPORT_SCHEDULE_JOB, createReportScheduleJobHandler(deps));

const app = createApp({
  deps,
  corsAllowedOrigins: config.CORS_ALLOWED_ORIGINS,
  logger,
  testAuth,
  // AUD-032: the OpenAPI document and Swagger UI are not published in production.
  apiDocs: config.NODE_ENV !== 'production',
  auth: supabaseAuth({
    verifier: createTokenVerifier({
      supabaseUrl: config.SUPABASE_URL,
      jwtSecret: config.SUPABASE_JWT_SECRET,
      bypassSecret: testAuth?.secret,
    }),
    resolver: createPrincipalResolver(txRunner, {
      onInvitationAccepted: createInvitationAcceptedAudit(deps),
      emailFallback: config.IDENTITY_EMAIL_FALLBACK,
      cacheTtlMs: config.PRINCIPAL_CACHE_TTL_MS,
      // Each use of the fallback is an account still to bind. The user id is logged, never the e-mail address.
      onEmailFallback: (userId) =>
        logger.warn({ userId }, 'identity resolved by e-mail: bind this account (tools/identity-binding.ts)'),
    }),
    // DEF-23 (manual test re-test 7): the token of a signed-out session is refused at once, not when it expires. Needs migration 0162.
    sessions: createSessionChecker(db, { onUnavailable: (reason) => logger.warn(reason) }),
  }),
});

const server = app.listen(config.PORT, () => {
  logger.info(`API listening on http://localhost:${config.PORT} (${config.NODE_ENV})`);
  void checkDatabase(db, config.DATABASE_URL).then((status) => {
    if (!status.connected) {
      logger.error(
        `Database NOT connected (${status.host}, ${status.mode}): ${redactSecrets(status.reason)}`,
      );
      return;
    }
    logger.info(`Database connected: ${status.database} on ${status.host} (${status.mode})`);
    if (status.missingMigrations.length > 0) {
      logger.warn(
        `Database is missing migrations ${status.missingMigrations.join(', ')}: the features that need them will fail until they are applied (tools/sql/audit-batch/README.md)`,
      );
    }
  });
});

// Publishes outbox events to their subscribers (automation triggers), and runs queued jobs and storage retention.
const formatWorkerError = (err: unknown): string => {
  if (err instanceof Error) {
    return err.message || err.name || 'Error';
  }
  if (typeof err === 'object' && err !== null) {
    return (err as any).message || (err as any).error || JSON.stringify(err);
  }
  return String(err || 'unknown');
};

let worker: { stop: () => void } | undefined;
if (config.BACKGROUND_WORKER_ENABLED) {
  worker = startBackgroundWorker({
    txRunner,
    outboxRelay: new OutboxRelay({ txRunner, subscribers: createOutboxSubscribers(deps) }),
    onWarning: (message) => logger.warn(`Background worker: ${message}`),
    onError: (stage, err) =>
      logger.error({ stage, error: redactSecrets(formatWorkerError(err)) }, 'background worker tick failed'),
  });
  logger.info('Background worker started (outbox relay and jobs, every 2 seconds)');
} else {
  logger.info('Background worker disabled on this instance (BACKGROUND_WORKER_ENABLED=false)');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'shutting down');
    worker?.stop();
    server.close(() => {
      void db.destroy().finally(() => process.exit(0));
    });
  });
}
