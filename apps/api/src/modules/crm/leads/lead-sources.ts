// apps/api/src/modules/crm/leads/lead-sources.ts — owner: Bhushan (task P4-02 of the multi-lender plan; migration 0114).
// Lead-capture connectors: an ad platform or marketplace posts each new enquiry here and the lead exists at once.
//   API-LSC-001 GET   /v1/lead-sources                      integration.manage or integration.read
//   API-LSC-002 POST  /v1/lead-sources                      integration.manage; Idempotency-Key. Answers the signing secret ONCE
//                                                           (a replay of the request answers signingSecret: null).
//   API-LSC-003 PATCH /v1/lead-sources/{id}                 integration.manage; If-Match. Name, branch, defaults, mapping, active.
//   API-LSC-004 POST  /v1/lead-sources/{id}/secret          integration.manage; If-Match. A new secret, answered once.
//   API-LSC-005 GET   /v1/lead-sources/{id}/events          integration.manage or integration.read; the latest events, newest first
//   API-LSC-006 POST  /public/v1/lead-sources/{id}/events   the provider's signed webhook (no user token; rate limited)
//   API-LSC-007 GET   /public/v1/lead-sources/{id}/events   Facebook's subscription handshake (hub.verify_token = the connector id)
// Nothing in a webhook call is trusted until it is verified: the connector comes from resolve_lead_source_connector (ACTIVE only), and
// the provider's signature is checked with the connector's secret. An unknown or inactive connector and a bad signature all answer the
// same 401, and nothing is stored. A verified event is kept once per connector and provider event id: a repeat answers 200 with
// duplicate: true and creates nothing. The lead is made by the ordinary lead create (consent recorded as source-declared, duplicate
// check, routing, first-contact task) and scored at once. An event that cannot become a lead is kept as REJECTED with the errors
// (field and issue only) and answered 200, so the provider does not retry it forever; the settings screen lists it.
// The secret is stored sealed (AES-256-GCM under a key derived from the deployment secret) and never returned after the answer that
// created it. Connector changes are audited in the same transaction.
import crypto from 'node:crypto';
import {
  AppError,
  LeadSourceConnectorCreateSchema,
  LeadSourceConnectorPatchSchema,
  LeadSourceEventQuerySchema,
  LeadSourceSecretRotateSchema,
  type LeadFieldMappingEntry,
  type LeadSourceConnector,
  type LeadSourceConnectorWithSecret,
  type LeadSourceEvent,
  type LeadSourceEventError,
  type LeadSourceProvider,
  type PermissionCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import express, { type Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, ifMatchVersion, requireCtx } from '../../../http/request';
import { rateLimit } from '../../../http/rate-limit';
import type { ApiDeps } from '../../types';
import type { LeadService } from './lead-service';
import { writeLeadScore } from './lead-score';
import {
  extractProviderFields,
  mapLeadFields,
  maskedFields,
  verifyProviderCall,
  type ConnectorConfig,
} from './lead-source-mapping';
import { parseInput } from './telecalling';

const MANAGE: PermissionCode[] = ['integration.manage'];
const READ: PermissionCode[] = ['integration.manage', 'integration.read'];
const CONNECTOR_ID = /^lsc_[0-9A-HJKMNP-TV-Z]{26}$/;
/** Webhook calls per minute from one address. A large campaign posts well below this; a flood is cut off before any database work. */
export const LEAD_SOURCE_WEBHOOK_PER_MINUTE = 300;

type ConnectorRow = {
  id: string;
  tenant_id: string;
  name: string;
  provider: LeadSourceProvider;
  secret_sealed: string;
  secret_hint: string;
  field_mapping: LeadFieldMappingEntry[] | string;
  branch_id: string;
  product_category: string | null;
  campaign: string | null;
  notice_version: string;
  active: boolean;
  last_event_at?: Date | string | null;
  lock_version: number;
  created_at: Date | string;
  updated_at: Date | string;
};

const iso = (v: Date | string) => new Date(v).toISOString();
const json = <T>(v: T | string): T => (typeof v === 'string' ? (JSON.parse(v) as T) : v);

// ---- the secret -------------------------------------------------------------------------------------------------------------------

const sealKey = (deploymentSecret: string) =>
  crypto.createHmac('sha256', deploymentSecret).update('dsa:lead-source-secrets:v1').digest();

export function sealLeadSourceSecret(plain: string, deploymentSecret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', sealKey(deploymentSecret), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}

export function openLeadSourceSecret(sealed: string, deploymentSecret: string): string {
  const raw = Buffer.from(sealed, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', sealKey(deploymentSecret), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

const generatedSecret = () => `lss_${crypto.randomBytes(24).toString('hex')}`;

function deploymentSecretOf(deps: ApiDeps): string {
  const s = deps.documentLinkSecret;
  if (!s || s.length < 32)
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Connector secrets cannot be stored in this deployment.');
  return s;
}

// ---- resources --------------------------------------------------------------------------------------------------------------------

export function toLeadSourceConnector(r: ConnectorRow): LeadSourceConnector {
  return {
    id: r.id,
    name: r.name,
    provider: r.provider,
    branchId: r.branch_id,
    productCategory: r.product_category,
    campaign: r.campaign,
    noticeVersion: r.notice_version,
    fieldMapping: json<LeadFieldMappingEntry[]>(r.field_mapping),
    active: r.active,
    secretHint: r.secret_hint,
    webhookPath: `/public/v1/lead-sources/${r.id}/events`,
    lastEventAt: r.last_event_at ? iso(r.last_event_at) : null,
    lockVersion: Number(r.lock_version),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

const connectorConfig = (r: ConnectorRow): ConnectorConfig => ({
  id: r.id,
  name: r.name,
  provider: r.provider,
  branchId: r.branch_id,
  productCategory: r.product_category,
  campaign: r.campaign,
  noticeVersion: r.notice_version,
  fieldMapping: json<LeadFieldMappingEntry[]>(r.field_mapping),
});

function requireAny(ctx: RequestContext, codes: PermissionCode[]): void {
  if (!ctx.principal.grants.some((g) => codes.includes(g.code))) {
    throw AppError.of('FORBIDDEN', `Permission denied: ${codes[0]} required.`, [
      { issue: 'PERMISSION_MISSING', meta: { permission: codes[0] } },
    ]);
  }
}

async function findConnector(tx: Tx, tenantId: string, id: string, lock = false): Promise<ConnectorRow> {
  const row = (
    await sql<ConnectorRow>`
      select c.*, (select max(e.received_at) from lead_source_event e where e.tenant_id = c.tenant_id and e.connector_id = c.id)
               as last_event_at
        from lead_source_connector c
       where c.tenant_id = ${tenantId} and c.id = ${id}
       ${lock ? sql`for update of c` : sql``}`.execute(tx)
  ).rows[0];
  if (!row) throw AppError.of('NOT_FOUND', 'Lead source not found.');
  return row;
}

function checkVersion(row: ConnectorRow, version: number): void {
  if (Number(row.lock_version) !== version) {
    throw AppError.of(
      'VERSION_CONFLICT',
      'The lead source was changed by someone else. Reload and try again.',
      [{ field: 'If-Match', issue: 'STALE', meta: { currentVersion: Number(row.lock_version) } }],
    );
  }
}

/** A branch of another tenant, or none, fails the composite foreign key: answered as a field error, not a server error. */
const branchFkError = (err: unknown): never => {
  if ((err as { code?: string }).code === '23503') {
    throw AppError.of('VALIDATION_ERROR', 'Choose a branch of this organisation.', [
      { field: 'branchId', issue: 'NOT_FOUND' },
    ]);
  }
  throw err;
};

const hintOf = (secret: string) => secret.slice(-4);
const hashed = (secret: string | undefined) =>
  secret ? `sha256:${crypto.createHash('sha256').update(secret).digest('hex')}` : undefined;

export function registerLeadSourceRoutes(router: Router, deps: ApiDeps): void {
  // API-LSC-001
  router.get('/lead-sources', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, READ);
    const rows = await deps.txRunner.withTenantTx(
      ctx,
      async (tx) =>
        (
          await sql<ConnectorRow>`
            select c.*, (select max(e.received_at) from lead_source_event e
                          where e.tenant_id = c.tenant_id and e.connector_id = c.id) as last_event_at
              from lead_source_connector c
             where c.tenant_id = ${ctx.principal.tenantId}
             order by c.created_at desc, c.id desc
             limit 200`.execute(tx)
        ).rows,
    );
    res.json({ data: rows.map(toLeadSourceConnector), meta: { nextCursor: null, limit: 200 } });
  });

  // API-LSC-002
  router.post('/lead-sources', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, MANAGE);
    const key = idempotencyKey(req);
    const input = parseInput(LeadSourceConnectorCreateSchema, req.body);
    const deploymentSecret = deploymentSecretOf(deps);
    let shown: string | null = null;
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        // The secret never reaches the idempotency table, not even as the request: only its hash is part of the request identity.
        { key, method: 'POST', path: '/v1/lead-sources', body: { ...input, secret: hashed(input.secret) } },
        async () => {
          const secret = input.secret ?? generatedSecret();
          shown = input.secret ? null : secret;
          const id = deps.ids.next('lsc');
          const row = (
            await sql<ConnectorRow>`
              insert into lead_source_connector (id, tenant_id, name, provider, secret_sealed, secret_hint, field_mapping, branch_id,
                                                 product_category, campaign, notice_version, created_by, updated_by)
              values (${id}, ${ctx.principal.tenantId}, ${input.name}, ${input.provider}, ${sealLeadSourceSecret(secret, deploymentSecret)},
                      ${hintOf(secret)}, ${JSON.stringify(input.fieldMapping)}::jsonb, ${input.branchId}, ${input.productCategory ?? null},
                      ${input.campaign ?? null}, ${input.noticeVersion}, ${ctx.principal.id}, ${ctx.principal.id})
              returning *`
              .execute(tx)
              .catch(branchFkError)
          ).rows[0]!;
          await deps.audit.record(tx, ctx, {
            action: 'lead_source_connector.created',
            entityType: 'lead_source_connector',
            entityId: id,
            after: {
              name: input.name,
              provider: input.provider,
              branchId: input.branchId,
              productCategory: input.productCategory ?? null,
              campaign: input.campaign ?? null,
              noticeVersion: input.noticeVersion,
              mappedFields: input.fieldMapping.length,
              secretSuppliedByOwner: input.secret !== undefined,
            },
            permissionUsed: 'integration.manage',
          });
          return { status: 201, body: toLeadSourceConnector(row), resourceRef: id };
        },
      ),
    );
    const body: LeadSourceConnectorWithSecret = {
      ...result.body,
      signingSecret: result.replayed ? null : shown,
    };
    res.set('ETag', `"${body.lockVersion}"`);
    res.set('Cache-Control', 'no-store');
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(body);
  });

  // API-LSC-003
  router.patch('/lead-sources/:id', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, MANAGE);
    const version = ifMatchVersion(req);
    const input = parseInput(LeadSourceConnectorPatchSchema, req.body);
    const id = String(req.params.id);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const cur = await findConnector(tx, ctx.principal.tenantId, id, true);
      checkVersion(cur, version);
      const mapping = input.fieldMapping ?? json<LeadFieldMappingEntry[]>(cur.field_mapping);
      const row = (
        await sql<ConnectorRow>`
          update lead_source_connector set
            name = ${input.name ?? cur.name},
            branch_id = ${input.branchId ?? cur.branch_id},
            product_category = ${input.productCategory !== undefined ? input.productCategory : cur.product_category},
            campaign = ${input.campaign !== undefined ? input.campaign : cur.campaign},
            notice_version = ${input.noticeVersion ?? cur.notice_version},
            field_mapping = ${JSON.stringify(mapping)}::jsonb,
            active = ${input.active ?? cur.active},
            updated_by = ${ctx.principal.id}
          where tenant_id = ${ctx.principal.tenantId} and id = ${id}
          returning *`
          .execute(tx)
          .catch(branchFkError)
      ).rows[0]!;
      const action =
        input.active === false && cur.active
          ? 'lead_source_connector.deactivated'
          : input.active === true && !cur.active
            ? 'lead_source_connector.activated'
            : 'lead_source_connector.updated';
      await deps.audit.record(tx, ctx, {
        action,
        entityType: 'lead_source_connector',
        entityId: id,
        before: {
          name: cur.name,
          branchId: cur.branch_id,
          productCategory: cur.product_category,
          campaign: cur.campaign,
          noticeVersion: cur.notice_version,
          mappedFields: json<LeadFieldMappingEntry[]>(cur.field_mapping).length,
          active: cur.active,
        },
        after: {
          name: row.name,
          branchId: row.branch_id,
          productCategory: row.product_category,
          campaign: row.campaign,
          noticeVersion: row.notice_version,
          mappedFields: mapping.length,
          active: row.active,
        },
        permissionUsed: 'integration.manage',
      });
      return toLeadSourceConnector({ ...row, last_event_at: cur.last_event_at });
    });
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });

  // API-LSC-004
  router.post('/lead-sources/:id/secret', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, MANAGE);
    const version = ifMatchVersion(req);
    const input = parseInput(LeadSourceSecretRotateSchema, req.body ?? {});
    const id = String(req.params.id);
    const deploymentSecret = deploymentSecretOf(deps);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const cur = await findConnector(tx, ctx.principal.tenantId, id, true);
      checkVersion(cur, version);
      if (cur.provider === 'FACEBOOK' && !input.secret) {
        throw AppError.of('VALIDATION_ERROR', 'Paste the new Facebook app secret.', [
          { field: 'secret', issue: 'REQUIRED' },
        ]);
      }
      const secret = input.secret ?? generatedSecret();
      const row = (
        await sql<ConnectorRow>`
          update lead_source_connector set secret_sealed = ${sealLeadSourceSecret(secret, deploymentSecret)},
                 secret_hint = ${hintOf(secret)}, updated_by = ${ctx.principal.id}
           where tenant_id = ${ctx.principal.tenantId} and id = ${id}
          returning *`.execute(tx)
      ).rows[0]!;
      await deps.audit.record(tx, ctx, {
        action: 'lead_source_connector.secret_rotated',
        entityType: 'lead_source_connector',
        entityId: id,
        before: { secretHint: cur.secret_hint },
        after: { secretHint: row.secret_hint, secretSuppliedByOwner: input.secret !== undefined },
        permissionUsed: 'integration.manage',
      });
      const out: LeadSourceConnectorWithSecret = {
        ...toLeadSourceConnector({ ...row, last_event_at: cur.last_event_at }),
        signingSecret: input.secret ? null : secret,
      };
      return out;
    });
    res.set('ETag', `"${body.lockVersion}"`);
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  // API-LSC-005
  router.get('/lead-sources/:id/events', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, READ);
    const q = parseInput(LeadSourceEventQuerySchema, req.query);
    const id = String(req.params.id);
    const rows = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await findConnector(tx, ctx.principal.tenantId, id);
      return (
        await sql<{
          id: string;
          connector_id: string;
          provider_event_id: string;
          status: 'CREATED' | 'REJECTED';
          lead_id: string | null;
          errors: LeadSourceEventError[] | string;
          payload: Record<string, string> | string;
          received_at: Date;
        }>`
          select * from lead_source_event
           where tenant_id = ${ctx.principal.tenantId} and connector_id = ${id}
             ${q.status ? sql`and status = ${q.status}` : sql``}
           order by received_at desc, id desc
           limit ${q.limit}`.execute(tx)
      ).rows;
    });
    const data: LeadSourceEvent[] = rows.map((r) => ({
      id: r.id,
      connectorId: r.connector_id,
      providerEventId: r.provider_event_id,
      status: r.status,
      leadId: r.lead_id,
      errors: json<LeadSourceEventError[]>(r.errors),
      fields: json<Record<string, string>>(r.payload),
      receivedAt: iso(r.received_at),
    }));
    res.json({ data, meta: { nextCursor: null, limit: q.limit } });
  });
}

// ---- the public webhook -----------------------------------------------------------------------------------------------------------

const unauthorised = () => AppError.of('UNAUTHENTICATED', 'The webhook could not be verified.');

const sourceCtx = (tenantId: string, branchId: string | null): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:lead-source',
    tenantId,
    primaryBranchId: branchId,
    managedTeamMemberIds: [],
    queueIds: [],
    // The connector may only create a lead, in its own branch.
    grants: branchId ? [{ code: 'lead.create', scope: 'BRANCH', branchIds: [branchId] }] : [],
    authTime: null,
  },
  correlationId: `lsw_${crypto.randomUUID()}`,
  now: new Date(),
});

type Resolved = {
  tenant_id: string;
  connector_id: string;
  provider: LeadSourceProvider;
  branch_id: string;
  secret_sealed: string;
};

async function resolveConnector(deps: ApiDeps, connectorId: string): Promise<Resolved | undefined> {
  if (!CONNECTOR_ID.test(connectorId)) return undefined;
  return deps.txRunner.withTenantTx(
    sourceCtx('SYSTEM', null),
    async (tx) =>
      (await sql<Resolved>`select * from app.resolve_lead_source_connector(${connectorId})`.execute(tx))
        .rows[0],
  );
}

/** A business refusal of the lead (mapping, validation, scope): kept as a REJECTED event. Anything else is a real failure. */
class EventRejected extends Error {
  constructor(readonly errors: LeadSourceEventError[]) {
    super('rejected');
  }
}
const REJECTABLE = new Set([
  'VALIDATION_ERROR',
  'FORBIDDEN',
  'INVALID_STATE',
  'NOT_FOUND',
  'MALFORMED_REQUEST',
]);

export type LeadSourceWebhookResult =
  | { received: true; duplicate: true }
  | { received: true; duplicate: false; status: 'CREATED' | 'REJECTED'; errors: LeadSourceEventError[] };

export async function receiveLeadSourceEvent(
  deps: ApiDeps,
  makeService: () => LeadService,
  input: { connectorId: string; headers: Record<string, string | undefined>; rawBody: Buffer; body: unknown },
): Promise<LeadSourceWebhookResult> {
  const entry = await resolveConnector(deps, input.connectorId);
  const deploymentSecret = deps.documentLinkSecret;
  if (!entry || !deploymentSecret) throw unauthorised();
  let secret: string;
  try {
    secret = openLeadSourceSecret(entry.secret_sealed, deploymentSecret);
  } catch {
    throw unauthorised();
  }
  const call = {
    headers: input.headers,
    rawBody: input.rawBody,
    body: input.body,
    nowSeconds: Date.now() / 1000,
  };
  if (!verifyProviderCall(entry.provider, secret, call)) throw unauthorised();

  const event = extractProviderFields(entry.provider, call);
  const ctx = sourceCtx(entry.tenant_id, entry.branch_id);
  const lockKey = `${entry.tenant_id}:${entry.connector_id}:${event.eventId}`;
  const leadKey = `lsrc_${crypto.createHash('sha256').update(lockKey).digest('hex').slice(0, 48)}`;
  const keep = async (
    tx: Tx,
    connector: ConnectorRow,
    status: 'CREATED' | 'REJECTED',
    leadId: string | null,
    errors: LeadSourceEventError[],
  ) => {
    await sql`
      insert into lead_source_event (id, tenant_id, connector_id, provider_event_id, status, lead_id, errors, payload, received_at)
      values (${deps.ids.next('lse')}, ${entry.tenant_id}, ${entry.connector_id}, ${event.eventId}, ${status}, ${leadId},
              ${JSON.stringify(errors)}::jsonb, ${JSON.stringify(maskedFields(json<LeadFieldMappingEntry[]>(connector.field_mapping), event.fields))}::jsonb,
              ${ctx.now})
      on conflict on constraint lead_source_event_once do nothing`.execute(tx);
  };
  // One event at a time per connector and event id, so two deliveries of one event never both make a lead.
  const seen = async (tx: Tx) => {
    await sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`.execute(tx);
    return (
      (
        await sql`select 1 from lead_source_event
                 where tenant_id = ${entry.tenant_id} and connector_id = ${entry.connector_id} and provider_event_id = ${event.eventId}`.execute(
          tx,
        )
      ).rows.length > 0
    );
  };

  try {
    return await deps.txRunner.withTenantTx(ctx, async (tx): Promise<LeadSourceWebhookResult> => {
      if (await seen(tx)) return { received: true, duplicate: true };
      const connector = await findConnector(tx, entry.tenant_id, entry.connector_id);
      if (event.isTest) throw new EventRejected([{ field: 'is_test', issue: 'TEST_EVENT' }]);
      const mapped = mapLeadFields(connectorConfig(connector), event);
      if (!mapped.input) throw new EventRejected(mapped.errors);
      const created = await makeService().createLead(tx, ctx, mapped.input, leadKey);
      await writeLeadScore(tx, entry.tenant_id, created.resource.id, ctx.now);
      await keep(tx, connector, 'CREATED', created.resource.id, mapped.errors);
      return { received: true, duplicate: false, status: 'CREATED', errors: mapped.errors };
    });
  } catch (err) {
    let errors: LeadSourceEventError[];
    if (err instanceof EventRejected) errors = err.errors;
    else if (err instanceof AppError && REJECTABLE.has(err.code)) {
      // Field and issue only: an error's message or meta may quote the value.
      errors = (err.details ?? []).map((d) => ({
        field: String(d.field ?? 'lead'),
        issue: String(d.issue ?? err.code),
      }));
      if (!errors.length) errors = [{ field: 'lead', issue: err.code }];
    } else throw err;
    return deps.txRunner.withTenantTx(ctx, async (tx): Promise<LeadSourceWebhookResult> => {
      if (await seen(tx)) return { received: true, duplicate: true };
      await keep(tx, await findConnector(tx, entry.tenant_id, entry.connector_id), 'REJECTED', null, errors);
      return { received: true, duplicate: false, status: 'REJECTED', errors };
    });
  }
}

/** API-LSC-006 and API-LSC-007, mounted under /public/v1 (whose JSON parser keeps the raw body for the signature). */
export function createPublicLeadSourceRouter(
  deps: ApiDeps,
  makeService: () => LeadService,
  opts: { perMinute?: number } = {},
): Router {
  const router = express.Router();
  const limiter = rateLimit({ perMinute: opts.perMinute ?? LEAD_SOURCE_WEBHOOK_PER_MINUTE });
  router.get('/lead-sources/:connectorId/events', limiter, async (req, res) => {
    const connectorId = String(req.params.connectorId);
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const entry = await resolveConnector(deps, connectorId);
    if (
      !entry ||
      entry.provider !== 'FACEBOOK' ||
      mode !== 'subscribe' ||
      token !== connectorId ||
      typeof challenge !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(challenge)
    )
      throw unauthorised();
    res.type('text/plain').send(challenge);
  });
  router.post('/lead-sources/:connectorId/events', limiter, async (req, res) => {
    const headers: Record<string, string | undefined> = {};
    for (const h of ['x-hub-signature-256', 'x-webhook-timestamp', 'x-webhook-signature', 'x-webhook-id'])
      headers[h] = req.get(h) ?? undefined;
    const result = await receiveLeadSourceEvent(deps, makeService, {
      connectorId: String(req.params.connectorId),
      headers,
      rawBody:
        (req as unknown as { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {})),
      body: req.body,
    });
    res.status(200).json(result);
  });
  return router;
}
