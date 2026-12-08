// apps/api/src/modules/crm/messaging/automated-send.ts — owner: Prathamesh (P4-08, messaging lane)
// The one way the system sends a message to a customer without a person clicking: a stage message and a drip step both end here. It adds
// nothing to the send-guard's rules: the message goes through MessagingService.sendMessage, so consent, opt-out, quiet hours, the hourly cap,
// the approved template, the provider and (for SMS in production) the DLT registration are checked exactly as for a person's send.
//
// What it adds is what a person would have typed: who the message is for (read from the subject), which template (by code, channel and
// language), and the variables (a fixed list of facts). And what a person would have decided when the guard says no: a message blocked only
// by quiet hours or the hourly cap is booked for later (RESCHEDULE), any other block is a recorded SKIP, never an error and never a fake send.
//
// Exactly once: the caller's idempotency key is the message's key, so a redelivered event or a retried job returns the message already sent
// instead of sending another. A blocked attempt rolls back (it leaves no message and no key), so it can be tried again.
import {
  AppError,
  STAGE_VARIABLES,
  type MessageChannel,
  type MessageRecord,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import type { MessagingService } from './messaging-service';
import { DEFAULT_TIMEZONE, nextOpenTime } from './quiet-hours';
import {
  applicationOfLenderCase,
  readStageFacts,
  readSubjectContact,
  type StageFacts,
  type StageSubjectType,
} from './subject-contact';

const nextUlid = monotonicFactory();

export const SYSTEM_SENDER_ID = 'SYSTEM:stage-messages';
/** How many times a message blocked by quiet hours or the hourly cap is booked again before it is given up as skipped. */
export const MAX_RESCHEDULES = 3;

export type SkipReason =
  | 'NO_TEMPLATE'
  | 'NO_CONTACT'
  | 'SUBJECT_NOT_FOUND'
  | 'VARIABLE_UNAVAILABLE'
  | 'CONSENT_REQUIRED'
  | 'CONSENT_WITHDRAWN'
  | 'OPT_OUT_CHANNEL'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'TEMPLATE_NOT_APPROVED'
  | 'RECIPIENT_INVALID'
  | 'QUIET_HOURS'
  | 'FREQUENCY_CAPPED'
  | 'BLOCKED';

export type AutomatedSendResult =
  /** The message exists: sent, or recorded as FAILED with its reason (a failed send is final and is never repeated). */
  | {
      kind: 'SENT';
      messageId: string;
      status: MessageRecord['status'];
      failureReason: string | null;
      replayed: boolean;
    }
  | { kind: 'SKIPPED'; reason: SkipReason }
  | { kind: 'RESCHEDULE'; runAt: Date; reason: 'QUIET_HOURS' | 'FREQUENCY_CAPPED' };

export interface AutomatedSendRequest {
  tenantId: string;
  subjectType: StageSubjectType;
  subjectId: string;
  channel: MessageChannel;
  templateCode: string;
  /** Names this message for ever: the same key returns the same message. */
  idempotencyKey: string;
  /** The application the message is about, and the lender case an event named (both optional: a lead has neither). */
  applicationId?: string | null;
  lenderCaseId?: string | null;
  /** True for a stage that tells the customer about a sanction: the amount said is then the sanctioned one. */
  preferSanctioned?: boolean;
  correlationId: string;
  now: Date;
  /**
   * The caller's own variables, added to the stage facts (F-07: the feedback link). They never replace a stage fact. A name the send-guard
   * treats as sensitive (containing token, pin, pan and the like) is still redacted before the message is stored.
   */
  extraVariables?: Record<string, string>;
}

export const systemContext = (tenantId: string, correlationId: string, now: Date): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: SYSTEM_SENDER_ID,
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    // Exactly the one grant a send needs, at the tenant's whole scope: the system acts for the tenant's own automation, nothing more.
    grants: [{ code: 'message.send', scope: 'TENANT', branchIds: [] }],
    authTime: null,
  },
  correlationId,
  now,
});

const BLOCK_TO_SKIP: Partial<Record<string, SkipReason>> = {
  CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  CONSENT_WITHDRAWN: 'CONSENT_WITHDRAWN',
  OPT_OUT_CHANNEL: 'OPT_OUT_CHANNEL',
  PROVIDER_NOT_CONFIGURED: 'PROVIDER_NOT_CONFIGURED',
  TEMPLATE_NOT_APPROVED: 'TEMPLATE_NOT_APPROVED',
  TEMPLATE_NOT_FOUND: 'NO_TEMPLATE',
  TEMPLATE_VARIABLES_INVALID: 'VARIABLE_UNAVAILABLE',
  RECIPIENT_INVALID: 'RECIPIENT_INVALID',
  SUBJECT_NOT_FOUND: 'SUBJECT_NOT_FOUND',
};

export class AutomatedSender {
  constructor(private readonly messaging: MessagingService) {}

  /**
   * Sends the tenant's template `templateCode` on `channel` to the subject. Runs in the caller's (job) transaction for what it reads; the send
   * itself is one MessagingService transaction. Throws only for what a retry can fix (a database error); every business outcome is a result.
   */
  async send(tx: Tx, request: AutomatedSendRequest): Promise<AutomatedSendResult> {
    const ctx = systemContext(request.tenantId, request.correlationId, request.now);

    const contact = await readSubjectContact(tx, request.subjectType, request.subjectId);
    if (!contact) return { kind: 'SKIPPED', reason: 'SUBJECT_NOT_FOUND' };
    const recipient =
      request.channel === 'EMAIL'
        ? contact.email
          ? { email: contact.email }
          : null
        : contact.mobile
          ? { mobile: contact.mobile }
          : null;
    if (!recipient) return { kind: 'SKIPPED', reason: 'NO_CONTACT' };

    // The template: the newest APPROVED version of this code on this channel in English (a lead's language is not recorded yet).
    const template = await sql<{ version: number }>`
      SELECT version FROM app.message_template
       WHERE code = ${request.templateCode} AND channel = ${request.channel} AND language = 'en' AND status = 'APPROVED'
       ORDER BY version DESC LIMIT 1`.execute(tx);
    if (!template.rows[0]) return { kind: 'SKIPPED', reason: 'NO_TEMPLATE' };

    const applicationId = request.applicationId ?? contact.applicationId;
    const facts = await readStageFacts(tx, request.tenantId, {
      applicationId,
      lenderCaseId: request.lenderCaseId ?? null,
      preferSanctioned: request.preferSanctioned ?? false,
    });
    const variables = { ...(request.extraVariables ?? {}), ...factsToVariables(contact.name, facts) };

    try {
      const { message, isReplayed } = await this.messaging.sendMessage(
        ctx,
        {
          subjectType: request.subjectType,
          subjectId: request.subjectId,
          channel: request.channel,
          templateCode: request.templateCode,
          templateVersion: template.rows[0].version,
          recipient,
          variables,
          correlationId: request.correlationId,
        },
        request.idempotencyKey,
      );
      const lastEntry = message.statusHistory[message.statusHistory.length - 1];
      return {
        kind: 'SENT',
        messageId: message.id,
        status: message.status,
        failureReason: message.status === 'FAILED' ? (lastEntry?.reason ?? null) : null,
        replayed: isReplayed,
      };
    } catch (err) {
      if (err instanceof AppError && err.code === 'SEND_BLOCKED') {
        const issue = err.details[0]?.issue ?? '';
        if (issue === 'QUIET_HOURS') {
          return { kind: 'RESCHEDULE', reason: 'QUIET_HOURS', runAt: await this.nextQuietEnd(tx, request) };
        }
        if (issue === 'FREQUENCY_CAPPED') {
          return { kind: 'RESCHEDULE', reason: 'FREQUENCY_CAPPED', runAt: nextHour(request.now) };
        }
        return { kind: 'SKIPPED', reason: BLOCK_TO_SKIP[issue] ?? 'BLOCKED' };
      }
      throw err;
    }
  }

  /** The first moment the tenant's quiet hours are over. */
  private async nextQuietEnd(tx: Tx, request: AutomatedSendRequest): Promise<Date> {
    const tz = await sql<{
      timezone: string;
    }>`SELECT timezone FROM app.tenant WHERE id = ${request.tenantId}`.execute(tx);
    return nextOpenTime(request.now, tz.rows[0]?.timezone ?? DEFAULT_TIMEZONE);
  }

  /** The application a lender case belongs to (the query event names only the case). */
  applicationOfCase(tx: Tx, lenderCaseId: string): Promise<string | null> {
    return applicationOfLenderCase(tx, lenderCaseId);
  }
}

/** The variables a stage message may fill, from the facts. A fact that does not exist is left out, so a template that needs it is skipped. */
export function factsToVariables(customerName: string, facts: StageFacts): Record<string, string> {
  const known: Record<(typeof STAGE_VARIABLES)[number], string | null> = {
    customerName: customerName.trim() || null,
    companyName: facts.companyName,
    applicationId: facts.applicationId,
    lenderName: facts.lenderName,
    loanAmount: facts.loanAmount,
    // No event carries a due date today: a template that needs one is skipped, never sent half empty.
    dueDate: null,
  };
  const out: Record<string, string> = {};
  for (const name of STAGE_VARIABLES) {
    const value = known[name];
    if (value) out[name] = value;
  }
  return out;
}

/** The start of the next hour (UTC) plus a minute: the hourly cap counts per clock hour. */
export function nextHour(now: Date): Date {
  const next = new Date(now);
  next.setUTCMinutes(0, 0, 0);
  return new Date(next.getTime() + 61 * 60_000);
}

/**
 * Records that an automatic message was not sent, and why, in the caller's transaction: an audit event naming only ids and the reason (never a
 * number, an address or any text). This is how an operator can answer "why did this customer get nothing?".
 */
export async function recordSkip(
  tx: Tx,
  tenantId: string,
  input: {
    key: string;
    reason: SkipReason | 'FLAG_OFF';
    channel: MessageChannel;
    templateCode: string;
    subjectType: string;
    subjectId: string;
    source: 'STAGE' | 'DRIP';
    correlationId: string;
    now: Date;
  },
): Promise<void> {
  await sql`
    INSERT INTO app.audit_event (id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, after, occurred_at)
    VALUES (${`aud_${nextUlid()}`}, ${tenantId}, 'SERVICE', ${SYSTEM_SENDER_ID}, 'message.stage_skipped', 'message_stage',
            ${input.key.slice(0, 200)}, ${input.correlationId},
            ${JSON.stringify({
              reason: input.reason,
              channel: input.channel,
              templateCode: input.templateCode,
              subjectType: input.subjectType,
              subjectId: input.subjectId,
              source: input.source,
            })}::jsonb, ${input.now})`.execute(tx);
}
