// apps/api/src/modules/crm/messaging/whatsapp-flows.ts — owner: Prathamesh (P3-03, messaging lane)
// The two flows that talk to a WhatsApp provider besides sending:
//   * processWhatsAppCallback: a delivery or read receipt, or a customer's reply, arrives from the provider. It is verified, kept once, and
//     moves the message forward; a reply is stored redacted; a STOP stops all further WhatsApp messages to that number and withdraws the
//     customer's contact consents. Everything is ONE tenant transaction with its audit and outbox events.
//   * syncTemplateProvider: asks the provider whether it has approved a template and records the answer.
// The tenant comes only from the callback path (public_entry_index), never from the request. Nothing here logs, and the customer's number
// and the text of a reply are never stored raw: only their hash and the redacted text are.
import crypto from 'node:crypto';
import {
  AppError,
  toE164Mobile,
  type ConsentPort,
  type MessageStatus,
  type MessageTemplate,
  type RequestContext,
  type Tx,
  type TxRunner,
  type WhatsAppProviderPort,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import { isOptOutText, redactInboundText } from './inbound-text';
import { nextMessageStatus } from './message-status';
import { SendEligibilityGuard, findMessageSubject } from './send-guard';

const nextUlid = monotonicFactory();

export interface CallbackEntry {
  tenantId: string;
  provider: string;
  connectionId: string;
}

export interface WhatsAppFlowDeps {
  txRunner: TxRunner;
  whatsappPort: WhatsAppProviderPort;
  consentPort?: ConsentPort;
}

export interface CallbackResult {
  received: true;
  processed: boolean;
  duplicate: boolean;
}

/** The purposes a customer's STOP withdraws. They are not per channel, so this also stops email and SMS to that customer. */
export const STOP_WITHDRAWS = ['CONTACT', 'MARKETING'] as const;
export const STOP_REASON = 'Customer replied STOP on WhatsApp';

const unauthorised = () => AppError.of('UNAUTHENTICATED', 'The webhook could not be verified.');

const serviceCtx = (tenantId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:whatsapp-webhook',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: `wa_${crypto.randomUUID()}`,
  now: new Date(),
});

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

/**
 * The hashes an earlier outbound message to this number may carry. New messages are hashed by the E.164 number; a message sent before
 * that rule hashed the number as it was typed (with or without the plus, or the bare ten digits), so those are looked up too.
 */
export function recipientHashCandidates(from: string): string[] {
  const e164 = toE164Mobile(from) ?? from.trim();
  const forms = new Set<string>([e164, e164.replace(/^\+/, '').toLowerCase()]);
  if (e164.startsWith('+91')) forms.add(e164.slice(3));
  return [...forms].map(sha256);
}

async function writeAudit(
  tx: Tx,
  ctx: RequestContext,
  action: string,
  entityType: string,
  entityId: string,
  after: Record<string, unknown>,
): Promise<void> {
  await sql`
    INSERT INTO app.audit_event (id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, after, occurred_at)
    VALUES (${`aud_${nextUlid()}`}, ${ctx.principal.tenantId}, ${ctx.principal.kind}, ${ctx.principal.id}, ${action}, ${entityType},
            ${entityId}, ${ctx.correlationId}, ${JSON.stringify(after)}::jsonb, ${ctx.now})`.execute(tx);
}

async function writeOutbox(
  tx: Tx,
  ctx: RequestContext,
  eventType: string,
  subjectType: string,
  subjectId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await sql`
    INSERT INTO app.outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload, correlation_id, chain_depth, created_at)
    VALUES (${`evt_${nextUlid()}`}, ${ctx.principal.tenantId}, ${eventType}, 1, ${subjectType}, ${subjectId},
            ${JSON.stringify(payload)}::jsonb, ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
}

/**
 * One provider callback. `entry` is what the callback path resolved to; `params` are the form fields exactly as received. Nothing is
 * trusted until the port has checked the signature, and a callback that fails the check changes nothing (the transaction is rolled back).
 */
export async function processWhatsAppCallback(
  deps: WhatsAppFlowDeps,
  entry: CallbackEntry,
  params: Record<string, string>,
  signature: string | undefined,
): Promise<CallbackResult> {
  const ctx = serviceCtx(entry.tenantId);
  return deps.txRunner.withTenantTx(ctx, async (tx) => {
    const read = await deps.whatsappPort.readCallback(tx, ctx, {
      connectionId: entry.connectionId,
      params,
      signature,
    });
    if (!read.valid) throw unauthorised();
    const callback = read.callback;
    if (callback.kind === 'IGNORED') return { received: true, processed: false, duplicate: false };

    const tenantId = entry.tenantId;
    const providerKey = entry.provider.toLowerCase();
    const eventId =
      callback.kind === 'RECEIPT'
        ? `${callback.providerMessageId}:${callback.status}`
        : callback.providerMessageId;

    // The reply's number and text are turned into a hash and a redacted copy at once; the raw values go no further than this block.
    const reply =
      callback.kind === 'REPLY'
        ? {
            hash: SendEligibilityGuard.hashRecipient({ mobile: callback.from }, 'WHATSAPP'),
            masked: SendEligibilityGuard.maskRecipient({ mobile: callback.from }, 'WHATSAPP'),
            candidates: recipientHashCandidates(callback.from),
            text: redactInboundText(callback.body),
            stop: isOptOutText(callback.body),
          }
        : null;

    // The provider event is kept once: a repeat answers 200 and changes nothing. The payload holds no number and no raw text.
    const payload =
      callback.kind === 'RECEIPT'
        ? {
            kind: 'RECEIPT',
            providerMessageId: callback.providerMessageId,
            status: callback.status,
            errorCode: callback.errorCode,
          }
        : {
            kind: 'REPLY',
            providerMessageId: callback.providerMessageId,
            recipientHash: reply!.hash,
            bodyRedacted: reply!.text,
          };
    const inserted = await sql<{ id: string }>`
      INSERT INTO app.inbound_webhook (id, tenant_id, provider, connection_id, provider_event_id, payload)
      VALUES (${`iwh_${nextUlid()}`}, ${tenantId}, ${providerKey}, ${entry.connectionId}, ${eventId}, ${JSON.stringify(payload)}::jsonb)
      ON CONFLICT (tenant_id, provider, provider_event_id) DO NOTHING
      RETURNING id`.execute(tx);
    if (!inserted.rows[0]) return { received: true, processed: false, duplicate: true };

    if (callback.kind === 'RECEIPT') {
      const found = await sql<{
        id: string;
        status: MessageStatus;
        status_history: unknown;
        subject_type: string;
        subject_id: string;
      }>`
        SELECT id, status, status_history, subject_type, subject_id FROM app.message
         WHERE tenant_id = ${tenantId} AND upper(provider) = ${entry.provider.toUpperCase()}
           AND provider_message_id = ${callback.providerMessageId} AND direction = 'OUTBOUND'
         FOR UPDATE`.execute(tx);
      const message = found.rows[0];
      if (!message) return { received: true, processed: false, duplicate: false };
      const next = nextMessageStatus(message.status, callback.status);
      if (next === null) return { received: true, processed: false, duplicate: false };

      const history = Array.isArray(message.status_history)
        ? (message.status_history as unknown[])
        : typeof message.status_history === 'string'
          ? (JSON.parse(message.status_history) as unknown[])
          : [];
      history.push({
        status: next,
        timestamp: ctx.now.toISOString(),
        providerEventId: eventId,
        ...(callback.errorCode ? { reason: `PROVIDER_ERROR_${callback.errorCode}` } : {}),
      });
      await sql`
        UPDATE app.message SET status = ${next}, status_history = ${JSON.stringify(history)}::jsonb, updated_by = ${ctx.principal.id}
         WHERE id = ${message.id} AND tenant_id = ${tenantId}`.execute(tx);
      await writeAudit(tx, ctx, 'message.status_changed', 'message', message.id, {
        status: next,
        providerEventId: eventId,
      });
      await writeOutbox(tx, ctx, 'message.status_changed', 'MESSAGE', message.id, {
        messageId: message.id,
        subjectType: message.subject_type,
        subjectId: message.subject_id,
        status: next,
      });
      return { received: true, processed: true, duplicate: false };
    }

    // A reply. Its subject is the one the customer was last messaged about on this number.
    const r = reply!;
    const last = await sql<{ subject_type: string; subject_id: string }>`
      SELECT subject_type, subject_id FROM app.message
       WHERE tenant_id = ${tenantId} AND channel = 'WHATSAPP' AND direction = 'OUTBOUND' AND status <> 'BLOCKED'
         AND recipient_hash IN (${sql.join(r.candidates.map((h) => sql`${h}`))})
       ORDER BY created_at DESC, id DESC LIMIT 1`.execute(tx);
    const subject = last.rows[0] ?? null;

    if (subject) {
      const messageId = `msg_${nextUlid()}`;
      const stored = await sql<{ id: string }>`
        INSERT INTO app.message (id, tenant_id, direction, channel, subject_type, subject_id, template_version_id, recipient_hash,
                                 recipient_masked, variables_redacted, provider, provider_message_id, status, status_history,
                                 blocked_reason, body_redacted, lock_version, created_at, created_by, updated_at, updated_by)
        VALUES (${messageId}, ${tenantId}, 'INBOUND', 'WHATSAPP', ${subject.subject_type}, ${subject.subject_id}, NULL, ${r.hash},
                ${r.masked}, '{}'::jsonb, ${entry.provider.toUpperCase()}, ${callback.providerMessageId}, 'DELIVERED',
                ${JSON.stringify([{ status: 'DELIVERED', timestamp: ctx.now.toISOString(), providerEventId: eventId }])}::jsonb,
                NULL, ${r.text}, 0, ${ctx.now}, ${ctx.principal.id}, ${ctx.now}, ${ctx.principal.id})
        ON CONFLICT DO NOTHING
        RETURNING id`.execute(tx);
      if (stored.rows[0]) {
        await writeAudit(tx, ctx, 'message.reply_received', 'message', messageId, { channel: 'WHATSAPP' });
        await writeOutbox(tx, ctx, 'message.reply_received', 'MESSAGE', messageId, {
          messageId,
          subjectType: subject.subject_type,
          subjectId: subject.subject_id,
        });
      }
    }

    if (r.stop) {
      // Stop first, then withdraw: even a number that matches no earlier message (so no subject) is never messaged again on WhatsApp.
      await sql`
        INSERT INTO app.message_opt_out (id, tenant_id, channel, recipient_hash, source, provider_event_id, subject_type, subject_id)
        VALUES (${`mop_${nextUlid()}`}, ${tenantId}, 'WHATSAPP', ${r.hash}, 'REPLY_STOP', ${eventId},
                ${subject?.subject_type ?? null}, ${subject?.subject_id ?? null})
        ON CONFLICT (tenant_id, channel, recipient_hash) DO NOTHING`.execute(tx);

      let withdrawn: string[] = [];
      if (subject && deps.consentPort) {
        const holder = await findMessageSubject(tx, subject.subject_type, subject.subject_id);
        if (holder && (holder.customerId || holder.leadId)) {
          const result = await deps.consentPort.withdrawActive(tx, ctx, {
            ...(holder.customerId ? { customerId: holder.customerId } : {}),
            ...(holder.leadId ? { leadId: holder.leadId } : {}),
            purposes: STOP_WITHDRAWS,
            reason: STOP_REASON,
          });
          withdrawn = result.consentIds;
        }
      }
      const entityId = subject?.subject_id ?? r.hash;
      await writeAudit(
        tx,
        ctx,
        'message.opt_out',
        subject ? subject.subject_type.toLowerCase() : 'recipient',
        entityId,
        {
          channel: 'WHATSAPP',
          consentsWithdrawn: withdrawn.length,
        },
      );
      await writeOutbox(tx, ctx, 'message.opted_out', subject?.subject_type ?? 'RECIPIENT', entityId, {
        channel: 'WHATSAPP',
        subjectType: subject?.subject_type ?? null,
        subjectId: subject?.subject_id ?? null,
        consentIds: withdrawn,
      });
    }
    return { received: true, processed: true, duplicate: false };
  });
}

// ── template approval ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
type TemplateRow = {
  id: string;
  tenant_id: string;
  code: string;
  channel: string;
  language: string;
  category: string;
  body: string;
  variables: unknown;
  provider_template_id: string | null;
  version: number;
  status: string;
  provider_status: string | null;
  provider_status_reason: string | null;
  provider_status_at: Date | null;
  dlt_entity_id: string | null;
  dlt_template_id: string | null;
  subject: string | null;
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
};

export function templateFromRow(r: TemplateRow): MessageTemplate {
  return {
    id: r.id as MessageTemplate['id'],
    tenantId: r.tenant_id,
    code: r.code,
    channel: r.channel as MessageTemplate['channel'],
    language: r.language,
    category: r.category as MessageTemplate['category'],
    body: r.body,
    variables:
      typeof r.variables === 'string'
        ? JSON.parse(r.variables)
        : (r.variables as MessageTemplate['variables']),
    providerTemplateId: r.provider_template_id,
    version: r.version,
    status: r.status as MessageTemplate['status'],
    providerStatus: (r.provider_status ?? 'NOT_SUBMITTED') as NonNullable<MessageTemplate['providerStatus']>,
    providerStatusReason: r.provider_status_reason,
    providerStatusAt: r.provider_status_at ? new Date(r.provider_status_at).toISOString() : null,
    dltEntityId: r.dlt_entity_id,
    dltTemplateId: r.dlt_template_id,
    subject: r.subject,
    lockVersion: r.lock_version,
    createdAt: new Date(r.created_at).toISOString(),
    createdBy: r.created_by,
    updatedAt: new Date(r.updated_at).toISOString(),
    updatedBy: r.updated_by,
  };
}

/**
 * Asks the provider for the approval state of one WhatsApp template and stores it. The state is the provider's answer or nothing: a
 * failed call changes no row. The template's content is untouched (an approved version is immutable).
 */
export async function syncTemplateProvider(
  deps: { txRunner: TxRunner; whatsappPort: WhatsAppProviderPort },
  ctx: RequestContext,
  templateId: string,
): Promise<MessageTemplate> {
  const tenantId = ctx.principal.tenantId;
  return deps.txRunner.withTenantTx(ctx, async (tx) => {
    const found = await sql<TemplateRow>`
      SELECT * FROM app.message_template WHERE id = ${templateId} AND tenant_id = ${tenantId} FOR UPDATE`.execute(
      tx,
    );
    const row = found.rows[0];
    if (!row) throw AppError.of('NOT_FOUND', `Template '${templateId}' was not found.`);
    if (row.channel !== 'WHATSAPP') {
      throw AppError.of('VALIDATION_ERROR', 'Only a WhatsApp template has a provider approval.', [
        { field: 'channel', issue: 'NOT_WHATSAPP' },
      ]);
    }
    if (!row.provider_template_id) {
      throw AppError.of('VALIDATION_ERROR', 'The template has no provider template id to check.', [
        { field: 'providerTemplateId', issue: 'REQUIRED' },
      ]);
    }

    const answer = await deps.whatsappPort.templateStatus(tx, ctx, {
      providerTemplateId: row.provider_template_id,
    });
    const updated = await sql<TemplateRow>`
      UPDATE app.message_template
         SET provider_status = ${answer.status}, provider_status_reason = ${answer.reason}, provider_status_at = ${ctx.now},
             updated_by = ${ctx.principal.id}
       WHERE id = ${templateId} AND tenant_id = ${tenantId}
      RETURNING *`.execute(tx);
    await writeAudit(tx, ctx, 'message_template.provider_synced', 'message_template', templateId, {
      providerStatus: answer.status,
      provider: answer.provider,
    });
    return templateFromRow(updated.rows[0]!);
  });
}
