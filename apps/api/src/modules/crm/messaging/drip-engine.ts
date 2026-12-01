// apps/api/src/modules/crm/messaging/drip-engine.ts — owner: Prathamesh (P4-08, messaging lane)
// Runs drip campaigns. Three parts:
//   * the OUTBOX SUBSCRIBER enrols a new lead in every ACTIVE campaign that starts on lead.created (once per campaign and event: a redelivered
//     event enrols nobody twice), books the first step, and stops a running enrolment at once when the customer replies on WhatsApp, opts out
//     or withdraws consent;
//   * the DRIP_STEP JOB sends one step: it checks every stop condition again first, sends through AutomatedSender (so the guard checks consent,
//     opt-out, quiet hours, template and provider exactly as for a person's send), then books the next step or completes the enrolment;
//   * a step due in the quiet hours is moved to the first moment they are over, and a message blocked by quiet hours or the hourly cap is booked
//     again (3 times at most, then that step is skipped and the enrolment goes on).
// A campaign is its own switch: an ACTIVE campaign runs, regardless of the stage-message flag.
//
// Stops: the customer replied (WhatsApp), opted out, consent is not live, the lead is no longer in the state it was enrolled in, the campaign was
// paused, the lead has no contact for the step's channel, or the step cannot be sent (no template, provider not connected). Inbound SMS and email
// are not read, so those two channels stop only by consent. Nothing here logs; the audit events name ids and a fixed reason only.
import type { DomainEventEnvelope, DripStopReason, RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import { globalJobQueue, type JobHandler } from '../../platform/job-queue';
import type { ApiDeps } from '../../types';
import {
  MAX_RESCHEDULES,
  SYSTEM_SENDER_ID,
  recordSkip,
  type AutomatedSender,
  type SkipReason,
} from './automated-send';
import { DEFAULT_TIMEZONE, isQuietAt, nextOpenTime } from './quiet-hours';
import { createAutomatedSender } from './sender-factory';
import { readSubjectContact } from './subject-contact';

const nextUlid = monotonicFactory();

export const DRIP_STEP_JOB = 'DRIP_STEP';

export interface DripJobPayload extends Record<string, unknown> {
  enrolmentId: string;
  position: number;
  /** How many times this step has already been booked again for quiet hours or the hourly cap. */
  reschedules: number;
}

/** One job per enrolment, step and rebooking: deterministic, so a step is never booked twice. */
export const dripJobId = (enrolmentId: string, position: number, reschedules = 0): string =>
  `job_${enrolmentId}_p${position}_r${reschedules}`.replace(/[^A-Za-z0-9_-]/g, '_');

/** Names the message of one step of one enrolment for ever (the database accepts only A-Z a-z 0-9 _ - in a key). */
export const dripIdempotencyKey = (enrolmentId: string, position: number): string =>
  `drip_${enrolmentId}_p${position}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128);

/** Why an enrolment stops when the guard (or the data) says no to a step. */
export function stopReasonForSkip(reason: SkipReason): DripStopReason {
  switch (reason) {
    case 'CONSENT_REQUIRED':
    case 'CONSENT_WITHDRAWN':
      return 'CONSENT_WITHDRAWN';
    case 'OPT_OUT_CHANNEL':
      return 'OPTED_OUT';
    case 'NO_CONTACT':
    case 'RECIPIENT_INVALID':
      return 'NO_CONTACT';
    default:
      return 'STEP_UNAVAILABLE';
  }
}

/** When a step due `delayMinutes` after `from` is sent: at that time, or the first moment after it that is not quiet hours. */
export function stepRunAt(from: Date, delayMinutes: number, timezone: string = DEFAULT_TIMEZONE): Date {
  const due = new Date(from.getTime() + delayMinutes * 60_000);
  return isQuietAt(due, timezone) ? nextOpenTime(due, timezone) : due;
}

type StepRow = {
  position: number;
  delay_minutes: number;
  channel: 'EMAIL' | 'SMS' | 'WHATSAPP';
  template_code: string;
};

async function tenantZone(tx: Tx, tenantId: string): Promise<string> {
  const r = await sql<{ timezone: string }>`SELECT timezone FROM app.tenant WHERE id = ${tenantId}`.execute(
    tx,
  );
  return r.rows[0]?.timezone ?? DEFAULT_TIMEZONE;
}

async function bookStep(
  tx: Tx,
  tenantId: string,
  enrolmentId: string,
  position: number,
  reschedules: number,
  runAt: Date,
): Promise<void> {
  const jobId = dripJobId(enrolmentId, position, reschedules);
  const exists = await sql<{ one: number }>`SELECT 1 AS one FROM job_queue WHERE id = ${jobId}`.execute(tx);
  if (exists.rows.length > 0) return;
  const payload: DripJobPayload = { enrolmentId, position, reschedules };
  await globalJobQueue.enqueue(tx, jobId, tenantId, DRIP_STEP_JOB, payload, runAt);
}

async function audit(
  tx: Tx,
  tenantId: string,
  action: string,
  enrolmentId: string,
  correlationId: string,
  after: Record<string, unknown>,
  now: Date,
): Promise<void> {
  await sql`
    INSERT INTO app.audit_event (id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, after, occurred_at)
    VALUES (${`aud_${nextUlid()}`}, ${tenantId}, 'SERVICE', ${SYSTEM_SENDER_ID}, ${action}, 'drip_enrolment', ${enrolmentId},
            ${correlationId}, ${JSON.stringify(after)}::jsonb, ${now})`.execute(tx);
}

async function stopEnrolment(
  tx: Tx,
  tenantId: string,
  enrolmentId: string,
  reason: DripStopReason,
  now: Date,
  correlationId: string,
): Promise<boolean> {
  const stopped = await sql<{ id: string }>`
    UPDATE app.drip_enrolment
       SET status = 'STOPPED', stop_reason = ${reason}, next_step_position = NULL, next_run_at = NULL,
           finished_at = ${now}, updated_at = ${now}
     WHERE tenant_id = ${tenantId} AND id = ${enrolmentId} AND status = 'ACTIVE'
    RETURNING id`.execute(tx);
  if (stopped.rows.length === 0) return false;
  await audit(tx, tenantId, 'drip_enrolment.stopped', enrolmentId, correlationId, { reason }, now);
  return true;
}

// ── enrolment and immediate stops (outbox subscriber) ──────────────────────────────────────────────────────────────────────────────
async function enrolLead(tx: Tx, ctx: RequestContext, event: DomainEventEnvelope): Promise<number> {
  const tenantId = ctx.principal.tenantId as string;
  const data = event.data as Record<string, unknown>;
  const leadId = typeof data.leadId === 'string' && data.leadId ? data.leadId : event.subject.id;
  const campaigns = await sql<{ id: string }>`
    SELECT id FROM app.drip_campaign
     WHERE tenant_id = ${tenantId} AND status = 'ACTIVE' AND entry_event_type = 'lead.created'
     ORDER BY created_at, id`.execute(tx);
  if (campaigns.rows.length === 0) return 0;
  const lead = await readSubjectContact(tx, 'LEAD', leadId);
  if (!lead || !lead.leadState) return 0;
  const zone = await tenantZone(tx, tenantId);
  let enrolled = 0;
  for (const campaign of campaigns.rows) {
    const first = await sql<StepRow>`
      SELECT position, delay_minutes, channel, template_code FROM app.drip_step
       WHERE tenant_id = ${tenantId} AND campaign_id = ${campaign.id} AND position = 1`.execute(tx);
    if (!first.rows[0]) continue;
    const runAt = stepRunAt(ctx.now, first.rows[0].delay_minutes, zone);
    const enrolmentId = `dre_${nextUlid()}`;
    // One enrolment per campaign and entry event, and one running enrolment per lead and campaign: a duplicate is ignored, not an error.
    const inserted = await sql<{ id: string }>`
      INSERT INTO app.drip_enrolment (id, tenant_id, campaign_id, subject_type, subject_id, entry_event_id, status, next_step_position,
                                      next_run_at, enrolled_state, created_at, updated_at)
      VALUES (${enrolmentId}, ${tenantId}, ${campaign.id}, 'LEAD', ${leadId}, ${event.id}, 'ACTIVE', 1, ${runAt}, ${lead.leadState},
              ${ctx.now}, ${ctx.now})
      ON CONFLICT DO NOTHING
      RETURNING id`.execute(tx);
    if (!inserted.rows[0]) continue;
    await bookStep(tx, tenantId, enrolmentId, 1, 0, runAt);
    await audit(
      tx,
      tenantId,
      'drip_enrolment.started',
      enrolmentId,
      ctx.correlationId,
      { campaignId: campaign.id, subjectType: 'LEAD', subjectId: leadId },
      ctx.now,
    );
    enrolled += 1;
  }
  return enrolled;
}

/** Stops the running enrolments of a subject because of what the customer did. `onlyIfStopOnReply` limits it to campaigns that stop on a reply. */
async function stopForSubject(
  tx: Tx,
  ctx: RequestContext,
  subjectId: string,
  reason: DripStopReason,
  onlyIfStopOnReply: boolean,
): Promise<number> {
  const tenantId = ctx.principal.tenantId as string;
  const running = await sql<{ id: string }>`
    SELECT e.id FROM app.drip_enrolment e
      JOIN app.drip_campaign c ON c.tenant_id = e.tenant_id AND c.id = e.campaign_id
     WHERE e.tenant_id = ${tenantId} AND e.subject_id = ${subjectId} AND e.status = 'ACTIVE'
       ${onlyIfStopOnReply ? sql`AND c.stop_on_reply` : sql``}
     FOR UPDATE OF e`.execute(tx);
  let stopped = 0;
  for (const row of running.rows) {
    if (await stopEnrolment(tx, tenantId, row.id, reason, ctx.now, ctx.correlationId)) stopped += 1;
  }
  return stopped;
}

/** The subscriber the outbox relay calls for every published event; it ignores the events drip campaigns do not care about. */
export function createDripSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (ctx, event) => {
    const data = event.data as Record<string, unknown>;
    const subjectId = typeof data.subjectId === 'string' ? data.subjectId : '';
    switch (event.type) {
      case 'lead.created':
        await deps.txRunner.withTenantTx(ctx, (tx) => enrolLead(tx, ctx, event));
        return;
      case 'message.reply_received':
        if (subjectId)
          await deps.txRunner.withTenantTx(ctx, (tx) => stopForSubject(tx, ctx, subjectId, 'REPLIED', true));
        return;
      case 'message.opted_out':
        if (subjectId)
          await deps.txRunner.withTenantTx(ctx, (tx) =>
            stopForSubject(tx, ctx, subjectId, 'OPTED_OUT', false),
          );
        return;
      case 'consent.withdrawn':
        if (subjectId)
          await deps.txRunner.withTenantTx(ctx, (tx) =>
            stopForSubject(tx, ctx, subjectId, 'CONSENT_WITHDRAWN', false),
          );
        return;
      default:
        return;
    }
  };
}

// ── one step (job) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const isPayload = (p: Record<string, unknown>): p is DripJobPayload =>
  typeof p.enrolmentId === 'string' && typeof p.position === 'number' && typeof p.reschedules === 'number';

type EnrolmentRow = {
  id: string;
  campaign_id: string;
  subject_id: string;
  status: string;
  next_step_position: number | null;
  enrolled_state: string;
  reschedules: number;
  created_at: Date;
  campaign_status: string;
  stop_on_reply: boolean;
  stop_on_stage_change: boolean;
};

/** After a step is done (sent, or skipped for good): book the next one, or complete the enrolment. */
async function advance(
  tx: Tx,
  tenantId: string,
  enrolment: EnrolmentRow,
  position: number,
  now: Date,
  correlationId: string,
): Promise<void> {
  const next = await sql<StepRow>`
    SELECT position, delay_minutes, channel, template_code FROM app.drip_step
     WHERE tenant_id = ${tenantId} AND campaign_id = ${enrolment.campaign_id} AND position = ${position + 1}`.execute(
    tx,
  );
  const step = next.rows[0];
  if (!step) {
    await sql`
      UPDATE app.drip_enrolment
         SET status = 'COMPLETED', next_step_position = NULL, next_run_at = NULL, finished_at = ${now}, updated_at = ${now}
       WHERE tenant_id = ${tenantId} AND id = ${enrolment.id} AND status = 'ACTIVE'`.execute(tx);
    await audit(
      tx,
      tenantId,
      'drip_enrolment.completed',
      enrolment.id,
      correlationId,
      { steps: position },
      now,
    );
    return;
  }
  const runAt = stepRunAt(now, step.delay_minutes, await tenantZone(tx, tenantId));
  await sql`
    UPDATE app.drip_enrolment
       SET next_step_position = ${step.position}, next_run_at = ${runAt}, reschedules = 0, updated_at = ${now}
     WHERE tenant_id = ${tenantId} AND id = ${enrolment.id} AND status = 'ACTIVE'`.execute(tx);
  await bookStep(tx, tenantId, enrolment.id, step.position, 0, runAt);
}

async function leadHasReplied(
  tx: Tx,
  tenantId: string,
  enrolment: EnrolmentRow,
  customerId: string | null,
): Promise<boolean> {
  const r = await sql<{ one: number }>`
    SELECT 1 AS one FROM app.message
     WHERE tenant_id = ${tenantId} AND direction = 'INBOUND' AND created_at > ${enrolment.created_at}
       AND ((subject_type = 'LEAD' AND subject_id = ${enrolment.subject_id})
            ${customerId ? sql`OR (subject_type = 'CUSTOMER' AND subject_id = ${customerId})` : sql``})
     LIMIT 1`.execute(tx);
  return r.rows.length > 0;
}

export async function runDripStep(
  tx: Tx,
  tenantId: string,
  payload: DripJobPayload,
  sender: AutomatedSender,
  now: Date,
): Promise<void> {
  const correlationId = `corr_drip_${payload.enrolmentId}_${payload.position}`;
  const found = await sql<EnrolmentRow>`
    SELECT e.id, e.campaign_id, e.subject_id, e.status, e.next_step_position, e.enrolled_state, e.reschedules, e.created_at,
           c.status AS campaign_status, c.stop_on_reply, c.stop_on_stage_change
      FROM app.drip_enrolment e
      JOIN app.drip_campaign c ON c.tenant_id = e.tenant_id AND c.id = e.campaign_id
     WHERE e.tenant_id = ${tenantId} AND e.id = ${payload.enrolmentId}
     FOR UPDATE OF e`.execute(tx);
  const enrolment = found.rows[0];
  // A job for an enrolment that has finished, or that has moved to another step, is stale: nothing to do and nothing to retry.
  if (!enrolment || enrolment.status !== 'ACTIVE' || enrolment.next_step_position !== payload.position)
    return;
  const stop = (reason: DripStopReason) =>
    stopEnrolment(tx, tenantId, enrolment.id, reason, now, correlationId).then(() => undefined);

  if (enrolment.campaign_status !== 'ACTIVE') return stop('CAMPAIGN_PAUSED');
  const contact = await readSubjectContact(tx, 'LEAD', enrolment.subject_id);
  if (!contact) return stop('STEP_UNAVAILABLE');
  if (enrolment.stop_on_stage_change && contact.leadState !== enrolment.enrolled_state)
    return stop('STAGE_CHANGED');
  if (enrolment.stop_on_reply && (await leadHasReplied(tx, tenantId, enrolment, contact.customerId)))
    return stop('REPLIED');

  const stepRow = await sql<StepRow>`
    SELECT position, delay_minutes, channel, template_code FROM app.drip_step
     WHERE tenant_id = ${tenantId} AND campaign_id = ${enrolment.campaign_id} AND position = ${payload.position}`.execute(
    tx,
  );
  const step = stepRow.rows[0];
  if (!step) return stop('STEP_UNAVAILABLE');

  const result = await sender.send(tx, {
    tenantId,
    subjectType: 'LEAD',
    subjectId: enrolment.subject_id,
    channel: step.channel,
    templateCode: step.template_code,
    idempotencyKey: dripIdempotencyKey(enrolment.id, step.position),
    correlationId,
    now,
  });

  const skip = (reason: SkipReason) =>
    recordSkip(tx, tenantId, {
      key: dripIdempotencyKey(enrolment.id, step.position),
      reason,
      channel: step.channel,
      templateCode: step.template_code,
      subjectType: 'LEAD',
      subjectId: enrolment.subject_id,
      source: 'DRIP',
      correlationId,
      now,
    });

  if (result.kind === 'SENT') {
    // Even a message the provider refused is a finished step: it is never repeated, and the next step is still the customer's to get.
    return advance(tx, tenantId, enrolment, step.position, now, correlationId);
  }
  if (result.kind === 'RESCHEDULE') {
    if (enrolment.reschedules >= MAX_RESCHEDULES) {
      await skip(result.reason);
      return advance(tx, tenantId, enrolment, step.position, now, correlationId);
    }
    const reschedules = enrolment.reschedules + 1;
    await sql`
      UPDATE app.drip_enrolment SET next_run_at = ${result.runAt}, reschedules = ${reschedules}, updated_at = ${now}
       WHERE tenant_id = ${tenantId} AND id = ${enrolment.id} AND status = 'ACTIVE'`.execute(tx);
    return bookStep(tx, tenantId, enrolment.id, step.position, reschedules, result.runAt);
  }
  await skip(result.reason);
  return stop(stopReasonForSkip(result.reason));
}

/** The job: sends one step, or books it again, or stops the enrolment and says why. */
export function createDripStepJobHandler(deps: ApiDeps): JobHandler {
  const sender = createAutomatedSender(deps);
  return async (tx, tenantId, raw) => {
    if (!isPayload(raw)) return; // not a job this handler booked: nothing to do, nothing to retry
    await runDripStep(tx, tenantId, raw, sender, new Date());
  };
}
