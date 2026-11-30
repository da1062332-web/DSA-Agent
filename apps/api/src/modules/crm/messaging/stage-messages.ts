// apps/api/src/modules/crm/messaging/stage-messages.ts — owner: Prathamesh (P4-08, messaging lane)
// Stage messages: when a lead is created, an application is logged in, a lender raises a query, a case is sanctioned, rejected or disbursed,
// the customer is told, on every channel the tenant has an approved template for. Two parts:
//   * the OUTBOX SUBSCRIBER (cheap, runs in the relay): for each matching event, and each channel with an approved template, it books one
//     STAGE_MESSAGE job. The job id is derived from the event, the channel and the stage, so an event delivered twice books it once.
//   * the JOB (does the work): resolves the subject, and sends through AutomatedSender. A message blocked only by quiet hours or the hourly
//     cap is booked again for later (at most MAX_RESCHEDULES times); any other no is recorded as a skip with its reason.
// Nothing happens for a tenant that has not switched messaging.stage_events on, and nothing is sent without consent, an approved template,
// a contact and a provider: those are the send-guard's rules, not repeated here.
import crypto from 'node:crypto';
import type {
  DomainEventEnvelope,
  MessageChannel,
  RequestContext,
  StageTemplateCode,
  Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import { globalJobQueue, type JobHandler } from '../../platform/job-queue';
import type { ApiDeps } from '../../types';
import { AutomatedSender, MAX_RESCHEDULES, recordSkip, type SkipReason } from './automated-send';
import { MessagingService } from './messaging-service';
import { STAGE_CHANNELS, isSanctionStage, stagesFor } from './stage-catalogue';
import type { StageSubjectType } from './subject-contact';

export const STAGE_MESSAGE_JOB = 'STAGE_MESSAGE';
export const STAGE_EVENTS_FLAG = 'messaging.stage_events';

/** The tenant's switch: its own override, else the platform default, else off. */
export async function stageEventsEnabled(tx: Tx, tenantId: string): Promise<boolean> {
  const r = await sql<{ enabled: boolean }>`
    select coalesce(
      (select value from tenant_feature_flag where tenant_id = ${tenantId} and key = ${STAGE_EVENTS_FLAG}),
      (select value from feature_flag where key = ${STAGE_EVENTS_FLAG} and scope = 'TENANT'),
      false) as enabled`.execute(tx);
  return Boolean(r.rows[0]?.enabled);
}

export interface StageJobPayload extends Record<string, unknown> {
  stage: StageTemplateCode;
  subjectType: StageSubjectType;
  /** Null for a lender-case event: the job finds the application from the case. */
  subjectId: string | null;
  lenderCaseId: string | null;
  eventId: string;
  channel: MessageChannel;
  reschedules: number;
}

const hash = (text: string) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);

/** The id of the job for one (event, channel, stage), and for its n-th booking again. Deterministic, so a redelivered event books nothing new. */
export const stageJobId = (
  eventId: string,
  channel: MessageChannel,
  stage: StageTemplateCode,
  attempt = 0,
): string => `job_stg_${hash(`${eventId}|${channel}|${stage}`)}${attempt > 0 ? `_r${attempt}` : ''}`;

/**
 * The key that names the message of one event, channel and stage for ever. The database accepts only letters, digits, underscore and hyphen in
 * an idempotency key (8 to 128 characters), so the stage code's dot becomes a hyphen; the fixed list of stages keeps that unambiguous.
 */
export const stageIdempotencyKey = (
  eventId: string,
  channel: MessageChannel,
  stage: StageTemplateCode,
): string =>
  `stage_${eventId}_${channel}_${stage.replace(/\./g, '-')}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128);

async function hasApprovedTemplate(
  tx: Tx,
  code: StageTemplateCode,
  channel: MessageChannel,
): Promise<boolean> {
  const r = await sql<{ one: number }>`
    SELECT 1 AS one FROM app.message_template
     WHERE code = ${code} AND channel = ${channel} AND language = 'en' AND status = 'APPROVED' LIMIT 1`.execute(
    tx,
  );
  return r.rows.length > 0;
}

async function bookJob(
  tx: Tx,
  tenantId: string,
  jobId: string,
  payload: StageJobPayload,
  runAt: Date,
): Promise<boolean> {
  const exists = await sql<{ one: number }>`SELECT 1 AS one FROM job_queue WHERE id = ${jobId}`.execute(tx);
  if (exists.rows.length > 0) return false;
  await globalJobQueue.enqueue(tx, jobId, tenantId, STAGE_MESSAGE_JOB, payload, runAt);
  return true;
}

/** Books the STAGE_MESSAGE jobs of one event. Idempotent per event id. Returns how many jobs it booked. */
export async function bookStageMessages(
  tx: Tx,
  ctx: RequestContext,
  event: DomainEventEnvelope,
): Promise<number> {
  const triggers = stagesFor(event);
  if (triggers.length === 0) return 0;
  const tenantId = ctx.principal.tenantId;
  if (!(await stageEventsEnabled(tx, tenantId))) return 0;
  let booked = 0;
  for (const trigger of triggers) {
    for (const channel of STAGE_CHANNELS) {
      // A channel with no approved template for this stage is the tenant's choice, not a failure: nothing is booked and nothing is recorded.
      if (!(await hasApprovedTemplate(tx, trigger.stage, channel))) continue;
      const payload: StageJobPayload = {
        stage: trigger.stage,
        subjectType: trigger.subjectType,
        subjectId: trigger.subjectId,
        lenderCaseId: trigger.lenderCaseId ?? null,
        eventId: event.id,
        channel,
        reschedules: 0,
      };
      if (await bookJob(tx, tenantId, stageJobId(event.id, channel, trigger.stage), payload, ctx.now))
        booked += 1;
    }
  }
  return booked;
}

/** The subscriber the outbox relay calls for every published event. */
export function createStageMessageSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (ctx, event) => {
    if (stagesFor(event).length === 0) return;
    await deps.txRunner.withTenantTx(ctx, (tx) => bookStageMessages(tx, ctx, event));
  };
}

const isPayload = (p: Record<string, unknown>): p is StageJobPayload =>
  typeof p.stage === 'string' &&
  typeof p.eventId === 'string' &&
  typeof p.channel === 'string' &&
  typeof p.subjectType === 'string' &&
  typeof p.reschedules === 'number';

/** The job: sends one stage message, or books it again, or records why it was not sent. */
export function createStageMessageJobHandler(deps: ApiDeps): JobHandler {
  const sender = new AutomatedSender(
    new MessagingService(deps.txRunner, undefined, {
      ...(deps.whatsappPort ? { whatsappPort: deps.whatsappPort } : {}),
      ...(deps.channelPort ? { channelPort: deps.channelPort } : {}),
      ...(deps.consentPort ? { consentPort: deps.consentPort } : {}),
    }),
  );
  return async (tx, tenantId, raw) => {
    if (!isPayload(raw)) return; // not a job this handler booked: nothing to do, nothing to retry
    const now = new Date();
    const correlationId = `corr_stage_${raw.eventId}`;
    const templateCode = raw.stage;
    const skip = async (reason: SkipReason | 'FLAG_OFF', subjectId: string | null) =>
      recordSkip(tx, tenantId, {
        key: stageIdempotencyKey(raw.eventId, raw.channel, raw.stage),
        reason,
        channel: raw.channel,
        templateCode,
        subjectType: raw.subjectType,
        subjectId: subjectId ?? 'unknown',
        source: 'STAGE',
        correlationId,
        now,
      });

    // The switch is read again when the job runs: a tenant that turns it off stops what is still waiting.
    if (!(await stageEventsEnabled(tx, tenantId))) return skip('FLAG_OFF', raw.subjectId);

    const subjectId =
      raw.subjectId ?? (raw.lenderCaseId ? await sender.applicationOfCase(tx, raw.lenderCaseId) : null);
    if (!subjectId) return skip('SUBJECT_NOT_FOUND', null);

    const result = await sender.send(tx, {
      tenantId,
      subjectType: raw.subjectType,
      subjectId,
      channel: raw.channel,
      templateCode,
      idempotencyKey: stageIdempotencyKey(raw.eventId, raw.channel, raw.stage),
      applicationId: raw.subjectType === 'LOAN_APPLICATION' ? subjectId : null,
      lenderCaseId: raw.lenderCaseId,
      preferSanctioned: isSanctionStage(raw.stage),
      correlationId,
      now,
    });

    if (result.kind === 'SENT') return;
    if (result.kind === 'SKIPPED') return skip(result.reason, subjectId);
    // Quiet hours or the hourly cap: book it again for when it is allowed, up to MAX_RESCHEDULES times, then give up as skipped.
    if (raw.reschedules >= MAX_RESCHEDULES) return skip(result.reason, subjectId);
    const next: StageJobPayload = { ...raw, subjectId, reschedules: raw.reschedules + 1 };
    await bookJob(
      tx,
      tenantId,
      stageJobId(raw.eventId, raw.channel, raw.stage, next.reschedules),
      next,
      result.runAt,
    );
  };
}
