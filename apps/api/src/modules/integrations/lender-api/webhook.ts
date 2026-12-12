// apps/api/src/modules/integrations/lender-api/webhook.ts — owner: Prathamesh (P4-11). A lender's signed status update.
//   POST /public/v1/lender-api/webhooks/{webhookPathId}   no user token: the path and the signature are the credential
// Nothing in the request is trusted until it is verified:
//   - the connection comes from the path (resolve_lender_api_entry), and must be ACTIVE;
//   - X-Lender-Signature is v1=HMAC-SHA256(the connection's apiSecret, X-Lender-Timestamp + '.' + raw body), the secret read from the vault when the
//     call arrives (the same production guard as any vendor call applies), never from a column;
//   - X-Lender-Timestamp must be within 5 minutes of now (a captured call cannot be replayed later);
//   - X-Lender-Event-Id is accepted once per connection (a repeat answers 200 with duplicate: true and changes nothing).
// Anything that fails to verify answers the same 401, so a caller learns nothing about which part was wrong. A verified call is KEPT (with its free
// text made safe) and announced as integration.webhook_received in one transaction; the subscriber below moves the case, so a lender is never made to
// wait for the case service, and a failure there is retried by the outbox, not by the lender.
import {
  AppError,
  LenderApiWebhookPayloadSchema,
  type DomainEventEnvelope,
  type RequestContext,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import { applyLenderUpdate, lenderApiContext, safeLenderText } from './apply-update';
import { findLenderConnectionById } from './connection-store';

/** inbound_webhook.provider for a lender's call (lower case: the table's own rule). */
export const LENDER_WEBHOOK_PROVIDER = 'lender-api';
const EVENT_ID = /^[A-Za-z0-9._:-]{1,120}$/;
const PATH_ID = /^lw_[A-Za-z0-9_-]{24,64}$/;

const unauthorised = () => AppError.of('UNAUTHENTICATED', 'The webhook could not be verified.');

const systemCtx = (tenantId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:lender-api-webhook',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: `law_${Date.now().toString(36)}`,
  now: new Date(),
});

export async function receiveLenderWebhook(
  deps: ApiDeps,
  input: {
    pathId: string;
    timestamp: string;
    signature: string;
    eventId: string;
    rawBody: Buffer;
    body: unknown;
  },
): Promise<{ received: true; duplicate: boolean }> {
  const { pathId, timestamp, signature, eventId, rawBody } = input;
  if (!PATH_ID.test(pathId) || !/^\d{9,11}$/.test(timestamp) || !signature || !EVENT_ID.test(eventId))
    throw unauthorised();
  const port = deps.lenderApiPort;
  if (!port) throw unauthorised();

  const entry = await deps.txRunner.withTenantTx(
    systemCtx('SYSTEM'),
    async (tx) =>
      (
        await sql<{ tenant_id: string; connection_id: string; lender_id: string }>`
          select tenant_id, connection_id, lender_id from app.resolve_lender_api_entry(${pathId})`.execute(tx)
      ).rows[0],
  );
  if (!entry) throw unauthorised();

  const ctx = systemCtx(entry.tenant_id);
  return deps.txRunner.withTenantTx(ctx, async (tx) => {
    // The signature, the skew and the connection's own credentials are checked by the port; any failure there is "not verified".
    if (!(await port.verifyWebhook(tx, ctx, entry.connection_id, { timestamp, rawBody, signature })))
      throw unauthorised();

    const parsed = LenderApiWebhookPayloadSchema.safeParse(input.body);
    if (!parsed.success) {
      throw AppError.of('VALIDATION_ERROR', 'The webhook body is not a banking partner status update.', [
        { field: 'body', issue: 'INVALID' },
      ]);
    }
    const p = parsed.data;
    // Only what the connector uses is kept, and free text is made safe first: nothing that looks like an identity or account number is stored.
    const kept = {
      reference: p.reference,
      status: p.status,
      reason: safeLenderText(p.reason) ?? null,
      query: p.query
        ? { text: safeLenderText(p.query.text) ?? null, dueDate: p.query.dueDate ?? null }
        : null,
    };
    const id = deps.ids.next('iwh');
    const inserted = await sql<{ id: string }>`
      insert into inbound_webhook (id, tenant_id, provider, connection_id, provider_event_id, payload)
      values (${id}, ${entry.tenant_id}, ${LENDER_WEBHOOK_PROVIDER}, ${entry.connection_id}, ${`${entry.connection_id}:${eventId}`}, ${JSON.stringify(kept)}::jsonb)
      on conflict (tenant_id, provider, provider_event_id) do nothing
      returning id`.execute(tx);
    if (!inserted.rows[0]) return { received: true as const, duplicate: true };
    await sql`
      insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload, correlation_id, chain_depth, created_at)
      values (${deps.ids.next('evt')}, ${entry.tenant_id}, 'integration.webhook_received', 1, 'INTEGRATION', ${entry.connection_id},
              ${JSON.stringify({ inboundWebhookId: id, provider: LENDER_WEBHOOK_PROVIDER, providerEventId: eventId })}::jsonb, ${ctx.correlationId}, 0, ${ctx.now})`.execute(
      tx,
    );
    return { received: true as const, duplicate: false };
  });
}

/** Outbox subscriber: a verified, stored lender call moves its case. At-least-once is safe: the second delivery finds the case already there. */
export function createLenderApiWebhookSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (relayCtx: RequestContext, event: DomainEventEnvelope) => {
    if (event.type !== 'integration.webhook_received') return;
    const data = event.data as { inboundWebhookId?: unknown; provider?: unknown };
    if (data.provider !== LENDER_WEBHOOK_PROVIDER || typeof data.inboundWebhookId !== 'string') return;
    const tenantId = relayCtx.principal.tenantId as string;
    const ctx = lenderApiContext(tenantId, relayCtx.correlationId);
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const row = (
        await sql<{ provider: string; connection_id: string; payload: unknown }>`
          select provider, connection_id, payload from inbound_webhook
           where tenant_id = ${tenantId} and id = ${data.inboundWebhookId as string}`.execute(tx)
      ).rows[0];
      if (!row || row.provider !== LENDER_WEBHOOK_PROVIDER) return;
      const connection = await findLenderConnectionById(tx, tenantId, row.connection_id);
      // A connection switched off since the call arrived no longer moves cases.
      if (!connection || !connection.active) return;
      const p = (typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload) as {
        reference?: string;
        status?: string;
        reason?: string | null;
        query?: { text: string | null; dueDate: string | null } | null;
      };
      if (typeof p.reference !== 'string' || typeof p.status !== 'string') return;
      await applyLenderUpdate(deps, tx, ctx, {
        connection,
        lenderReference: p.reference,
        lenderStatus: p.status,
        reasonText: p.reason ?? null,
        query: p.query && p.query.text ? { text: p.query.text, dueDate: p.query.dueDate } : null,
        via: 'WEBHOOK',
      });
    });
  };
}
