// apps/api/src/modules/integrations/lender-email/inbound.ts — task F-05 (Prathamesh's lane, built by Dipanshu). A lender's email, as an email
// provider's signed inbound webhook delivers it.
//   POST /public/v1/lender-email/inbound/{pathId}   no user token: the path and the signature are the credential
// Nothing in the request is trusted until it is verified:
//   - the tenant comes from the path (resolve_lender_email_inbox), and the inbox must be on;
//   - X-Email-Signature is v1=HMAC-SHA256(the inbox's signing secret, X-Email-Timestamp + '.' + raw body); the secret is stored sealed;
//   - X-Email-Timestamp must be within 5 minutes of now (a captured call cannot be replayed later);
//   - the message id is accepted once per tenant (a repeat answers 200 with duplicate: true and changes nothing).
// Anything that fails to verify answers the same 401. A verified email is read against the lenders' rules at once, and only what was read is
// kept: the message id, the sender's domain, the lender, rule, reference, status, matched case, and a masked excerpt. The body, the subject and
// the address are never stored. The email is announced as integration.webhook_received in the same transaction; the subscriber below applies a
// confident match on an automatic rule, so the provider never waits for the case service and a failure there is retried by the outbox.
// Automatic also needs (review of 2026-12-09) a DKIM pass for the sender's domain, reported by the provider in `authentication`: the webhook
// signature proves who delivered the email, not who wrote it. And only UNDER_PROCESSING and QUERY_RAISED are ever set automatically.
// Attachments are ignored (a lender's MIS file goes through the MIS import, P1-07).
import {
  AppError,
  InboundLenderEmailPayloadSchema,
  type InboundLenderEmailPayload,
  type DomainEventEnvelope,
  type LenderEmailStatus,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import type { ApiDeps } from '../../types';
import { automaticStatus, maskedExcerpt, parseLenderEmail, senderVerified } from './parse';
import {
  LENDER_EMAIL_PROVIDER,
  activeRules,
  applyEmailStatus,
  deploymentSecretOf,
  lenderEmailContext,
  openInboxSecret,
  verifyEmailSignature,
  type Row,
} from './store';

const MAX_SKEW_SECONDS = 300;
const PATH_ID = /^le_[A-Za-z0-9_-]{32,64}$/;
const unauthorised = () => AppError.of('UNAUTHENTICATED', 'The email could not be verified.');

export interface InboundEmailCall {
  pathId: string;
  timestamp: string;
  signature: string;
  rawBody: Buffer;
  body: unknown;
  /** The time the call is checked against; the route passes the request's moment. */
  now: Date;
}

export async function receiveLenderEmail(
  deps: ApiDeps,
  call: InboundEmailCall,
): Promise<{ received: true; duplicate: boolean }> {
  const { pathId, timestamp, signature, rawBody, now } = call;
  if (!PATH_ID.test(pathId) || !/^\d{9,11}$/.test(timestamp) || !signature) throw unauthorised();
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) throw unauthorised();

  const entry = await deps.txRunner.withTenantTx(
    lenderEmailContext('SYSTEM', 'lender_email_resolve', now),
    async (tx) =>
      (
        await sql<{ tenant_id: string; inbox_id: string; secret_sealed: string }>`
          select tenant_id, inbox_id, secret_sealed from app.resolve_lender_email_inbox(${pathId})`.execute(
          tx,
        )
      ).rows[0],
  );
  if (!entry) throw unauthorised();
  let secret: string;
  try {
    secret = openInboxSecret(entry.secret_sealed, deploymentSecretOf(deps));
  } catch {
    throw unauthorised();
  }
  if (!verifyEmailSignature(secret, timestamp, rawBody, signature)) throw unauthorised();

  const parsedBody = InboundLenderEmailPayloadSchema.safeParse(call.body);
  if (!parsedBody.success) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'The body is not an inbound email (messageId, from, subject, text).',
      [{ field: 'body', issue: 'INVALID' }],
    );
  }
  const email = parsedBody.data;
  const ctx = lenderEmailContext(entry.tenant_id, `lem_${now.getTime().toString(36)}`, now);

  return deps.txRunner.withTenantTx(ctx, async (tx) => {
    const stored = await storeLenderEmail(deps, tx, ctx, email, {
      tenantId: entry.tenant_id,
      inboxId: entry.inbox_id,
      now,
    });
    return { received: true as const, duplicate: stored.duplicate };
  });
}

export interface StoreLenderEmailOptions {
  tenantId: string;
  inboxId: string;
  /** The moment the email is recorded as received. */
  now: Date;
  /**
   * Typed into the CRM rather than delivered by an email service (API-LEM-012). It is read against the same rules, but it carries no
   * authentication, so it is never sender-verified and never applies itself. The table's CHECK refuses any other combination.
   */
  simulated?: boolean;
}

/**
 * Reads one email against the lenders' rules and records what was read: the de-duplication, the parse, the case lookup, the row and the
 * outbox event. Shared by the signed inbound webhook and the simulate route, so a simulated email proves what a delivered one would do.
 */
export async function storeLenderEmail(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  email: InboundLenderEmailPayload,
  opts: StoreLenderEmailOptions,
): Promise<{ duplicate: boolean; emailId: string | null }> {
  const simulated = opts.simulated === true;
  const webhookId = deps.ids.next('iwh');
  const inserted = await sql<{ id: string }>`
    insert into inbound_webhook (id, tenant_id, provider, connection_id, provider_event_id, payload)
    values (${webhookId}, ${opts.tenantId}, ${LENDER_EMAIL_PROVIDER}, ${opts.inboxId}, ${email.messageId},
            ${JSON.stringify({ messageId: email.messageId })}::jsonb)
    on conflict (tenant_id, provider, provider_event_id) do nothing
    returning id`.execute(tx);
  if (!inserted.rows[0]) return { duplicate: true as const, emailId: null };

  const parsed = parseLenderEmail(await activeRules(tx), email);
  const verified =
    simulated || !parsed.rule
      ? false
      : senderVerified(parsed.senderDomain, parsed.rule.senderDomain, email.authentication);
  let caseId: string | null = null;
  let outcome = parsed.problem as string | null;
  if (!outcome && parsed.rule && parsed.reference) {
    const found = await deps.lenderCaseStatusPort?.findByReference(
      tx,
      parsed.rule.lenderId,
      parsed.reference,
    );
    caseId = found?.id ?? null;
    outcome = !caseId
      ? 'NO_CASE'
      : !parsed.rule.automatic
        ? 'NOT_AUTOMATIC'
        : !verified
          ? 'SENDER_NOT_VERIFIED'
          : !automaticStatus(parsed.status)
            ? 'STATUS_NEEDS_REVIEW'
            : null;
  }
  const emailId = deps.ids.next('lme');
  // A confident automatic match is recorded as NOT_AUTOMATIC until the subscriber applies it: if applying fails for good, the email is
  // already in the queue with a truthful reason.
  const storedOutcome = outcome ?? 'NOT_AUTOMATIC';
  await sql`
    insert into inbound_lender_email (id, tenant_id, message_id, inbound_webhook_id, sender_domain, lender_id, rule_id, parsed_reference,
                                      parsed_status, matched_case_id, sender_verified, simulated, excerpt_masked, state, outcome, automatic,
                                      received_at, created_by, updated_by)
    values (${emailId}, ${opts.tenantId}, ${email.messageId}, ${webhookId}, ${parsed.senderDomain || 'unknown'},
            ${parsed.rule?.lenderId ?? null}, ${parsed.rule?.id ?? null}, ${parsed.reference}, ${parsed.status}, ${caseId},
            ${verified}, ${simulated},
            ${maskedExcerpt(email.subject, email.text)}, 'PENDING', ${storedOutcome}, ${!simulated && outcome === null}, ${opts.now},
            ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload, correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${opts.tenantId}, 'integration.webhook_received', 1, 'INTEGRATION', ${opts.inboxId},
            ${JSON.stringify({ inboundWebhookId: webhookId, provider: LENDER_EMAIL_PROVIDER, inboundLenderEmailId: emailId })}::jsonb,
            ${ctx.correlationId}, 0, ${opts.now})`.execute(tx);
  return { duplicate: false as const, emailId };
}

/**
 * Applies one stored email when it is a confident match on an automatic rule and still PENDING; otherwise leaves it for review. Safe to call
 * twice: the second call finds it no longer PENDING, or the case already in that status.
 */
export async function applyInboundEmail(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  emailId: string,
): Promise<'APPLIED' | 'PENDING' | 'SKIPPED'> {
  const row = (
    await sql<Row>`select * from inbound_lender_email where id = ${emailId} for update`.execute(tx)
  ).rows[0];
  if (
    !row ||
    row.state !== 'PENDING' ||
    !row.automatic ||
    !row.sender_verified ||
    !automaticStatus((row.parsed_status as LenderEmailStatus | null) ?? null) ||
    !row.matched_case_id ||
    !row.parsed_status ||
    !row.lender_id
  )
    return 'SKIPPED';
  // The rule may have been switched off or made manual since the email arrived.
  const rule = (
    await sql<Row>`select automatic, active from lender_email_rule where id = ${String(row.rule_id)}`.execute(
      tx,
    )
  ).rows[0];
  if (!rule || !rule.automatic || !rule.active) return 'SKIPPED';

  const result = await applyEmailStatus(deps, tx, ctx, {
    caseId: String(row.matched_case_id),
    lenderId: String(row.lender_id),
    status: row.parsed_status as never,
    emailId,
    queryText: String(row.excerpt_masked),
    reference: row.parsed_reference ? String(row.parsed_reference) : null,
  });
  if (result.applied) {
    await sql`
      update inbound_lender_email
         set state = 'APPLIED', outcome = 'APPLIED_AUTOMATICALLY', applied_status = ${result.status},
             resolved_by = ${ctx.principal.id}, resolved_at = ${ctx.now}, updated_by = ${ctx.principal.id}
       where id = ${emailId}`.execute(tx);
    await deps.audit.record(tx, ctx, {
      action: 'lender_email.applied',
      entityType: 'INBOUND_LENDER_EMAIL',
      entityId: emailId,
      after: { caseId: row.matched_case_id, status: result.status, automatic: true },
    });
    return 'APPLIED';
  }
  await sql`
    update inbound_lender_email set outcome = ${result.outcome}, automatic = false, updated_by = ${ctx.principal.id}
     where id = ${emailId}`.execute(tx);
  return 'PENDING';
}

/** Outbox subscriber: a verified, stored lender email moves its case when the rule says so. At-least-once is safe (see applyInboundEmail). */
export function createLenderEmailSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (relayCtx: RequestContext, event: DomainEventEnvelope) => {
    if (event.type !== 'integration.webhook_received') return;
    const data = event.data as { provider?: unknown; inboundLenderEmailId?: unknown };
    if (data.provider !== LENDER_EMAIL_PROVIDER || typeof data.inboundLenderEmailId !== 'string') return;
    const tenantId = relayCtx.principal.tenantId as string;
    const ctx = lenderEmailContext(tenantId, relayCtx.correlationId);
    await deps.txRunner.withTenantTx(ctx, (tx) =>
      applyInboundEmail(deps, tx, ctx, data.inboundLenderEmailId as string),
    );
  };
}
