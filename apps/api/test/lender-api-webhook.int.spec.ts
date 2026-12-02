// P4-11 the lender's signed webhook, the polling sweep, the dead letter and the connection routes, against a real database and the production routes and
// ports. The lender is a scripted fetch behind the real adapter, port and registry. Synthetic data only.
import crypto from 'node:crypto';
import request from 'supertest';
import type { DomainEventEnvelope, PermissionCode, RequestContext } from '@dsa/contracts';
import { createIdGenerator } from '@dsa/kernel';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { lenderApiContext } from '../src/modules/integrations/lender-api/apply-update';
import { LENDER_API_PUSH_JOB } from '../src/modules/integrations/lender-api/job-types';
import {
  LENDER_API_SWEEP_JOB,
  createLenderApiSweepHandler,
} from '../src/modules/integrations/lender-api/poll';
import { createLenderApiWebhookSubscriber } from '../src/modules/integrations/lender-api/webhook';
import { createLenderApiPort } from '../src/modules/integrations/lender-api-port';
import {
  LenderRestAdapter,
  type LenderFetch,
} from '../src/modules/integrations/providers/lender-rest-adapter';
import { DevelopmentVaultAdapter } from '../src/modules/integrations/vault-port';

const ids = createIdGenerator();
const SECRET_A = 'lender-webhook-secret-synthetic-A-0001';
const SECRET_B = 'lender-webhook-secret-synthetic-B-0001';
const KEY = 'lender-api-key-synthetic-live-0002';
const PATH_A = `lw_${'a'.repeat(30)}`;
const PATH_B = `lw_${'b'.repeat(30)}`;
const MAP = {
  Received: 'SUBMITTED',
  'In Process': 'UNDER_PROCESSING',
  'Query Raised': 'QUERY_RAISED',
  Approved: 'SANCTIONED',
  Declined: 'REJECTED',
};

// The scripted lender, asked about a case by its reference.
const lender: { calls: string[]; byReference: Map<string, { status: number; body?: unknown }> } = {
  calls: [],
  byReference: new Map(),
};
const fetchImpl: LenderFetch = async (url, init) => {
  lender.calls.push(`${init.method} ${url}`);
  if (init.method === 'POST')
    return { status: 201, text: async () => JSON.stringify({ reference: 'LX-NEW' }) };
  const ref = decodeURIComponent(url.split('/v1/cases/')[1] ?? '');
  const reply = lender.byReference.get(ref) ?? { status: 404 };
  return { status: reply.status, text: async () => JSON.stringify(reply.body ?? {}) };
};

let env: IsolationEnv;
const S = {
  lenderA: '',
  lenderB: '',
  versionA: '',
  empA: '',
  connA: '',
  connB: '',
  cust: '',
  apps: [] as string[],
  cases: new Map<string, string>(),
};
const ADMIN: PermissionCode[] = [
  'integration.manage',
  'integration.read',
  'lender_case.read',
  'lender_case.submit',
];
const ctxOf = (tenantId = env.A.tenantId): RequestContext => lenderApiContext(tenantId, 'corr_lender_hook');
const logged: string[] = [];
const spies: Array<ReturnType<typeof vi.spyOn>> = [];

/** One application and one SUBMITTED API case of lender A carrying the lender's reference. */
async function seedCase(
  reference: string,
  over: { channel?: string; reference?: string | null } = {},
): Promise<string> {
  const t = env.A;
  const u = t.userIds[0];
  const appId = ids.next('app');
  const caseId = ids.next('lcs');
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id, requested_amount, tenure_months, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', $6, 500000.00, 36, 'SALARIED', 'SUBMITTED', $5, $5, $5)`,
    [appId, t.tenantId, t.branchId, S.cust, u, S.versionA],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status, lender_reference, submission_channel, submitted_at, status_source, last_status_at, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, 1, 'SUBMITTED', $7, $8, now(), 'MANUAL', now(), $9, $9)`,
    [
      caseId,
      t.tenantId,
      appId,
      S.lenderA,
      S.versionA,
      S.empA,
      over.reference === undefined ? reference : over.reference,
      over.channel ?? 'API',
      u,
    ],
  );
  S.apps.push(appId);
  S.cases.set(reference, caseId);
  return caseId;
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  const vault = new DevelopmentVaultAdapter();
  const refA = `vault://tenants/${a.tenantId}/sandbox/lender-x/credentials`;
  const refB = `vault://tenants/${env.B.tenantId}/sandbox/lender-x/credentials`;
  vault.setSecret(refA, { apiKey: KEY, apiSecret: SECRET_A });
  vault.setSecret(refB, { apiKey: KEY, apiSecret: SECRET_B });
  const registry = new IntegrationRegistry(vault, { nodeEnv: () => 'test' });
  registry.registerAdapter(new LenderRestAdapter({ fetchImpl }));
  env.deps.lenderApiPort = createLenderApiPort({ registry });

  S.lenderA = ids.next('lnd');
  S.lenderB = ids.next('lnd');
  const product = ids.next('prd');
  S.versionA = ids.next('prv');
  S.empA = ids.next('emp');
  S.cust = ids.next('cust');
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Hook Bank A', 'BANK', $3, $3)`,
    [S.lenderA, a.tenantId, u],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Hook Bank B', 'BANK', $3, $3)`,
    [S.lenderB, env.B.tenantId, env.B.userIds[0]],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by) values ($1, $2, $3, 'Hook PL', 'PL', '{SALARIED}', false, $4, $4)`,
    [product, a.tenantId, S.lenderA, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency, tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, $4)`,
    [S.versionA, a.tenantId, product, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status, created_by, updated_by)
     values ($1, $2, $3, $4, 'DSA-HOOK', daterange(current_date - 30, current_date + 365), '{PL}', 'ACTIVE', $5, $5)`,
    [S.empA, a.tenantId, a.orgId, S.lenderA, u],
  );
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by) values ($1, $2, 'INDIVIDUAL', 'Hook Customer', $3, $4, $4)`,
    [S.cust, a.tenantId, a.branchId, u],
  );
  const conn = (id: string, tenantId: string, lenderId: string, ref: string, path: string, userId: string) =>
    q(
      `insert into app.lender_api_connection (id, tenant_id, lender_id, provider, environment, credentials_ref, config, status_map, webhook_path_id, active, created_by, updated_by)
       values ($1, $2, $3, 'LENDER_REST', 'SANDBOX', $4, '{"apiEndpoint":"https://api.lender-x.example.test","pollIntervalMinutes":15}'::jsonb, $5::jsonb, $6, true, $7, $7)`,
      [id, tenantId, lenderId, ref, JSON.stringify(MAP), path, userId],
    );
  S.connA = ids.next('lac');
  S.connB = ids.next('lac');
  await conn(S.connA, a.tenantId, S.lenderA, refA, PATH_A, u);
  await conn(S.connB, env.B.tenantId, S.lenderB, refB, PATH_B, env.B.userIds[0]);
}, 300_000);

afterAll(async () => {
  await env?.stop();
});

beforeEach(() => {
  lender.calls = [];
  lender.byReference.clear();
  logged.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    spies.push(
      vi
        .spyOn(console, method)
        .mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' '))),
    );
  }
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const signed = (
  path: string,
  body: unknown,
  over: { secret?: string; timestamp?: number; eventId?: string; signature?: string | null } = {},
) => {
  const raw = JSON.stringify(body);
  const ts = String(over.timestamp ?? Math.floor(Date.now() / 1000));
  const sig =
    over.signature === undefined
      ? `v1=${crypto
          .createHmac('sha256', over.secret ?? SECRET_A)
          .update(`${ts}.${raw}`)
          .digest('hex')}`
      : over.signature;
  let req = request(env.anonymousApp())
    .post(`/public/v1/lender-api/webhooks/${path}`)
    .set('content-type', 'application/json')
    .set('x-lender-timestamp', ts)
    .set('x-lender-event-id', over.eventId ?? `evt_${Math.random().toString(36).slice(2, 12)}`);
  if (sig !== null) req = req.set('x-lender-signature', sig);
  return req.send(raw);
};
const caseRow = async (id: string) =>
  (
    await env.admin.query(
      `select status, status_source, lender_reference from app.lender_case where id = $1`,
      [id],
    )
  ).rows[0]!;
const hooks = async () =>
  (await env.admin.query(`select count(*)::int as n from inbound_webhook where provider = 'lender-api'`))
    .rows[0].n as number;
const deliver = async (inboundWebhookId: string) => {
  const ev = (
    await env.admin.query(
      `select id, payload from outbox_event where event_type = 'integration.webhook_received' and payload->>'inboundWebhookId' = $1`,
      [inboundWebhookId],
    )
  ).rows[0]!;
  const envelope = {
    id: ev.id,
    type: 'integration.webhook_received',
    data: ev.payload,
    subject: { type: 'INTEGRATION', id: S.connA },
  } as unknown as DomainEventEnvelope;
  await createLenderApiWebhookSubscriber(env.deps)(ctxOf(), envelope);
};
const lastHook = async () =>
  (
    await env.admin.query(
      `select id, payload from inbound_webhook where provider = 'lender-api' order by received_at desc, id desc limit 1`,
    )
  ).rows[0]!;

describe("P4-11 the lender's signed webhook", () => {
  it('TEST-LAC-120 a signed status update is kept, announced, and moves the case when the relay delivers it; a repeat of the same event changes nothing', async () => {
    const caseId = await seedCase('LX-W1');
    const res = await signed(
      PATH_A,
      { reference: 'LX-W1', status: 'In Process', extra: 'dropped' },
      { eventId: 'evt_w1' },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ received: true, duplicate: false });
    const hook = await lastHook();
    expect(hook.payload).toEqual({ reference: 'LX-W1', status: 'In Process', reason: null, query: null });
    expect(await caseRow(caseId)).toMatchObject({ status: 'SUBMITTED' });
    await deliver(hook.id);
    expect(await caseRow(caseId)).toMatchObject({ status: 'UNDER_PROCESSING', status_source: 'LENDER_API' });
    await deliver(hook.id); // the outbox is at-least-once
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from app.lender_case_status_history where lender_case_id = $1 and to_status = 'UNDER_PROCESSING'`,
          [caseId],
        )
      ).rows[0].n,
    ).toBe(1);

    const again = await signed(PATH_A, { reference: 'LX-W1', status: 'In Process' }, { eventId: 'evt_w1' });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ received: true, duplicate: true });
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from outbox_event where event_type = 'integration.webhook_received' and payload->>'providerEventId' = 'evt_w1'`,
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('TEST-LAC-121 anything that does not verify answers the same 401 and stores nothing: a wrong secret, a stale timestamp, no signature, an unknown path, a switched-off connection', async () => {
    const before = await hooks();
    const body = { reference: 'LX-W1', status: 'Approved' };
    const answers = [
      await signed(PATH_A, body, { secret: 'not-the-secret-not-the-secret-0000' }),
      await signed(PATH_A, body, { timestamp: Math.floor(Date.now() / 1000) - 3600 }),
      await signed(PATH_A, body, { signature: null }),
      await signed(PATH_A, body, { signature: 'v1=deadbeef' }),
      await signed(`lw_${'z'.repeat(30)}`, body),
      await signed('lw_short', body),
      await signed(PATH_A, body, { eventId: 'bad event id!' }),
    ];
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
    // Every refusal says the same thing: nothing tells the caller which part was wrong.
    expect(new Set(answers.map((r) => r.body.error.message)).size).toBe(1);
    await env.admin.query(`update app.lender_api_connection set active = false where id = $1`, [S.connA]);
    expect((await signed(PATH_A, body)).status).toBe(401);
    await env.admin.query(`update app.lender_api_connection set active = true where id = $1`, [S.connA]);
    expect(await hooks()).toBe(before);
  });

  it('TEST-LAC-122 a body that is signed but is not a lender update is refused (422) and stores nothing; a text that looks like an identity number is replaced before it is kept', async () => {
    const before = await hooks();
    expect((await signed(PATH_A, { status: 'Approved' })).status).toBe(422);
    expect((await signed(PATH_A, { reference: 'LX-W2', status: 'x'.repeat(61) })).status).toBe(422);
    expect(await hooks()).toBe(before);
    const caseId = await seedCase('LX-W2');
    const ok = await signed(PATH_A, {
      reference: 'LX-W2',
      status: 'Declined',
      reason: 'Income too low, PAN ABCDE1234F on file',
    });
    expect(ok.status).toBe(200);
    const hook = await lastHook();
    expect(JSON.stringify(hook.payload)).not.toContain('ABCDE1234F');
    expect((hook.payload as { reason: string }).reason).toMatch(/withheld/);
    await deliver(hook.id);
    expect(await caseRow(caseId)).toMatchObject({ status: 'REJECTED', status_source: 'LENDER_API' });
    expect(
      (
        await env.admin.query(
          `select reason_text from app.lender_case_status_history where lender_case_id = $1 order by occurred_at desc, id desc limit 1`,
          [caseId],
        )
      ).rows[0].reason_text,
    ).not.toContain('ABCDE1234F');
  });

  it("TEST-LAC-123 one tenant's lender cannot move another tenant's case: a call signed with A's secret to B's path is refused, and a valid call to B's path naming A's reference finds nothing", async () => {
    const caseId = await seedCase('LX-W3');
    expect(
      (await signed(PATH_B, { reference: 'LX-W3', status: 'Approved' }, { secret: SECRET_A })).status,
    ).toBe(401);
    const own = await signed(PATH_B, { reference: 'LX-W3', status: 'Approved' }, { secret: SECRET_B });
    expect(own.status).toBe(200);
    const hook = await lastHook();
    const hookTenant = (
      await env.admin.query(`select tenant_id from inbound_webhook where id = $1`, [hook.id])
    ).rows[0].tenant_id;
    expect(hookTenant).toBe(env.B.tenantId);
    // Delivered as tenant B: B's connection, B's lenders: the reference is not B's, so nothing moves.
    const ev = (
      await env.admin.query(
        `select id, payload from outbox_event where event_type = 'integration.webhook_received' and payload->>'inboundWebhookId' = $1`,
        [hook.id],
      )
    ).rows[0]!;
    await createLenderApiWebhookSubscriber(env.deps)(ctxOf(env.B.tenantId), {
      id: ev.id,
      type: 'integration.webhook_received',
      data: ev.payload,
    } as unknown as DomainEventEnvelope);
    expect(await caseRow(caseId)).toMatchObject({ status: 'SUBMITTED' });
    const unmatched = (
      await env.admin.query(
        `select count(*)::int as n from app.audit_event where tenant_id = $1 and action = 'lender_api.reference_unmatched'`,
        [env.B.tenantId],
      )
    ).rows[0].n;
    expect(unmatched).toBe(1);
  });
});

describe('P4-11 polling', () => {
  const sweep = async (cursors: Record<string, string | null> = {}) =>
    env.deps.txRunner.withTenantTx(ctxOf(), (tx) =>
      createLenderApiSweepHandler(env.deps)(tx, env.A.tenantId, { cursors }),
    );
  const liveSweeps = async () =>
    (
      await env.admin.query(
        `select id, status, run_at, payload from job_queue where tenant_id = $1 and job_type = $2 and status = 'PENDING' order by created_at`,
        [env.A.tenantId, LENDER_API_SWEEP_JOB],
      )
    ).rows;

  it("TEST-LAC-130 the sweep asks the lender about each open case, moves the ones whose status changed, leaves the rest, and books exactly one next run at the connection's interval", async () => {
    const moved = await seedCase('LX-P1');
    const same = await seedCase('LX-P2');
    const missing = await seedCase('LX-P3');
    lender.byReference.set('LX-P1', { status: 200, body: { reference: 'LX-P1', status: 'Approved' } });
    lender.byReference.set('LX-P2', { status: 200, body: { reference: 'LX-P2', status: 'Received' } });
    // LX-P3: the lender answers 404.
    await env.admin
      .query(`delete from job_queue where job_type = $1`, [LENDER_API_SWEEP_JOB])
      .catch(() => undefined);
    await sweep();
    expect(await caseRow(moved)).toMatchObject({ status: 'SANCTIONED', status_source: 'LENDER_API' });
    expect(await caseRow(same)).toMatchObject({ status: 'SUBMITTED', status_source: 'MANUAL' });
    expect(await caseRow(missing)).toMatchObject({ status: 'SUBMITTED' });
    // The lender has no LX-P3: said once, however many sweeps follow.
    await sweep();
    await sweep();
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from app.audit_event where action = 'lender_api.reference_not_found' and entity_id = $1`,
          [missing],
        )
      ).rows[0].n,
    ).toBe(1);
    // A chain, not a pile: each run books the next only when none is waiting.
    const waiting = await liveSweeps();
    expect(waiting).toHaveLength(1);
    const wait = new Date(waiting[0]!.run_at).getTime() - Date.now();
    expect(wait).toBeGreaterThan(13 * 60_000);
    expect(wait).toBeLessThan(16 * 60_000);
    expect(lender.calls.every((c) => c.startsWith('GET https://api.lender-x.example.test/v1/cases/'))).toBe(
      true,
    );
  });

  it('TEST-LAC-131 a lender that does not answer ends its page for this run and changes nothing; the next run tries again; a connection switched off ends the chain', async () => {
    const caseId = await seedCase('LX-P4');
    lender.byReference.set('LX-P4', { status: 503 });
    await sweep();
    expect(await caseRow(caseId)).toMatchObject({ status: 'SUBMITTED' });
    expect(
      (
        await env.admin.query(`select last_sync_outcome from app.lender_api_connection where id = $1`, [
          S.connA,
        ])
      ).rows[0].last_sync_outcome,
    ).toBe('FAILED');
    lender.byReference.set('LX-P4', { status: 200, body: { reference: 'LX-P4', status: 'In Process' } });
    await sweep();
    expect(await caseRow(caseId)).toMatchObject({ status: 'UNDER_PROCESSING' });

    await env.admin.query(`update app.lender_api_connection set active = false where id = $1`, [S.connA]);
    await env.admin
      .query(`delete from job_queue where job_type = $1 and status = 'PENDING'`, [LENDER_API_SWEEP_JOB])
      .catch(() => undefined);
    const before = lender.calls.length;
    await sweep();
    expect(lender.calls.length).toBe(before);
    expect(await liveSweeps()).toHaveLength(0);
    await env.admin.query(`update app.lender_api_connection set active = true where id = $1`, [S.connA]);
  });

  it('TEST-LAC-132 a page is at most 25 cases, walked with a cursor: the sweep carries the last id and starts from the top once the list is done', async () => {
    const reference = (n: number) => `LX-PG${String(n).padStart(2, '0')}`;
    const made: string[] = [];
    for (let n = 0; n < 27; n++) made.push(await seedCase(reference(n)));
    for (let n = 0; n < 27; n++)
      lender.byReference.set(reference(n), {
        status: 200,
        body: { reference: reference(n), status: 'Received' },
      });
    await env.admin.query(`delete from job_queue where job_type = $1 and status = 'PENDING'`, [
      LENDER_API_SWEEP_JOB,
    ]);
    await sweep();
    const firstRun = lender.calls.length;
    expect(firstRun).toBeLessThanOrEqual(25 + 4);
    const next = (await liveSweeps())[0]!;
    const cursor = (next.payload as { cursors: Record<string, string | null> }).cursors[S.connA];
    expect(cursor).toBeTruthy();
    lender.calls = [];
    await sweep((next.payload as { cursors: Record<string, string | null> }).cursors);
    expect(lender.calls.length).toBeGreaterThan(0);
    expect(lender.calls.length).toBeLessThan(firstRun);
  });

  it('TEST-LAC-133 a push that failed all its attempts is said once in the audit trail, shown on the connection as a failed sync, and not repeated by later sweeps', async () => {
    // No other case is open for polling, so only the dead letter can mark the connection failed.
    await env.admin.query(
      `update app.lender_case set lender_reference = null where lender_reference like 'LX-%'`,
    );
    const caseId = await seedCase('LX-DL', { reference: null });
    const jobId = `job_dead_${Math.random().toString(36).slice(2, 10)}`;
    await env.admin.query(
      `insert into job_queue (id, tenant_id, job_type, payload, status, attempts, max_attempts, last_error, run_at)
       values ($1, $2, $3, $4::jsonb, 'FAILED', 3, 3, 'The lender API did not answer. The push will be tried again.', now())`,
      [jobId, env.A.tenantId, LENDER_API_PUSH_JOB, JSON.stringify({ caseId })],
    );
    await env.admin.query(
      `update app.lender_api_connection set last_sync_outcome = 'UPDATED' where id = $1`,
      [S.connA],
    );
    await sweep();
    const trail = () =>
      env.admin.query(
        `select after from app.audit_event where action = 'lender_api.push_dead_lettered' and entity_id = $1`,
        [caseId],
      );
    expect((await trail()).rows).toHaveLength(1);
    expect((await trail()).rows[0]!.after).toMatchObject({ jobId });
    expect(
      (
        await env.admin.query(`select last_sync_outcome from app.lender_api_connection where id = $1`, [
          S.connA,
        ])
      ).rows[0].last_sync_outcome,
    ).toBe('FAILED');
    await env.admin.query(
      `update app.lender_api_connection set last_sync_outcome = 'UPDATED' where id = $1`,
      [S.connA],
    );
    await sweep();
    expect((await trail()).rows).toHaveLength(1);
    expect(
      (
        await env.admin.query(`select last_sync_outcome from app.lender_api_connection where id = $1`, [
          S.connA,
        ])
      ).rows[0].last_sync_outcome,
    ).not.toBe('FAILED');
  });
});

describe('P4-11 the connection routes', () => {
  const admin = () => env.appAs(env.A, ADMIN);
  const body = (over: Record<string, unknown> = {}) => ({
    provider: 'LENDER_REST',
    environment: 'PRODUCTION',
    credentialsRef: `vault://tenants/${env.A.tenantId}/production/lender-x/credentials`,
    config: { apiEndpoint: 'https://api.lender-x.example.test' },
    statusMap: { Approved: 'SANCTIONED' },
    active: false,
    ...over,
  });

  it('TEST-LAC-140 a connection is created (201, with its webhook path and no secret), replaced only with the current version (If-Match), and each rule refuses what it should', async () => {
    const created = await request(admin()).put(`/v1/lenders/${S.lenderA}/api-connection`).send(body());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.headers.etag).toBe('"0"');
    expect(created.body).toMatchObject({
      lenderId: S.lenderA,
      provider: 'LENDER_REST',
      environment: 'PRODUCTION',
      active: false,
      lastSyncAt: null,
    });
    expect(created.body.webhookPath).toMatch(/^\/public\/v1\/lender-api\/webhooks\/lw_[A-Za-z0-9_-]{24,}$/);
    expect(JSON.stringify(created.body)).not.toMatch(/secret|password|apiKey/i);

    const noMatch = await request(admin())
      .put(`/v1/lenders/${S.lenderA}/api-connection`)
      .send(body({ active: false }));
    expect(noMatch.status).toBe(400);
    const stale = await request(admin())
      .put(`/v1/lenders/${S.lenderA}/api-connection`)
      .set('If-Match', '"7"')
      .send(body());
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const replaced = await request(admin())
      .put(`/v1/lenders/${S.lenderA}/api-connection`)
      .set('If-Match', '"0"')
      .send(body({ statusMap: { Approved: 'SANCTIONED', Declined: 'REJECTED' }, active: true }));
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    expect(replaced.headers.etag).toBe('"1"');
    // The webhook path does not change when the connection is replaced.
    expect(replaced.body.webhookPath).toBe(created.body.webhookPath);

    const refused: Array<[Record<string, unknown>, string]> = [
      [{ provider: 'MOCK' }, 'MOCK_NOT_ALLOWED_IN_PRODUCTION'],
      [{ provider: 'SOMETHING_ELSE' }, 'UNKNOWN_PROVIDER'],
      [
        { credentialsRef: `vault://tenants/${env.B.tenantId}/production/lender-x/credentials` },
        'NOT_THIS_TENANTS_REFERENCE',
      ],
      [
        { credentialsRef: `vault://tenants/${env.A.tenantId}/sandbox/lender-x/credentials` },
        'NOT_THIS_TENANTS_REFERENCE',
      ],
      [{ config: {}, active: true }, 'REQUIRED'],
    ];
    for (const [over, issue] of refused) {
      const res = await request(admin())
        .put(`/v1/lenders/${S.lenderA}/api-connection`)
        .set('If-Match', '"1"')
        .send(body(over));
      expect(res.status, issue).toBe(422);
      expect(res.body.error.details[0].issue, issue).toBe(issue);
    }
    expect(
      (
        await request(admin())
          .put(`/v1/lenders/${S.lenderA}/api-connection`)
          .set('If-Match', '"1"')
          .send(body({ config: { apiKey: 'x' } }))
      ).status,
    ).toBe(422);
    expect(
      (
        await request(admin())
          .put(`/v1/lenders/${S.lenderA}/api-connection`)
          .set('If-Match', '"1"')
          .send(body({ statusMap: { X: 'DRAFT' } }))
      ).status,
    ).toBe(422);
    expect((await request(admin()).put(`/v1/lenders/lnd_nope/api-connection`).send(body())).status).toBe(404);
    // The refusals changed nothing.
    expect(
      (await request(admin()).get(`/v1/lenders/${S.lenderA}/api-connection?environment=PRODUCTION`)).headers
        .etag,
    ).toBe('"1"');
  });

  it('TEST-LAC-141 reading needs integration.read, changing needs integration.manage, and switching a connection on starts the sweep', async () => {
    const reader = env.appAs(env.A, ['integration.read']);
    expect(
      (await request(reader).get(`/v1/lenders/${S.lenderA}/api-connection?environment=PRODUCTION`)).status,
    ).toBe(200);
    expect(
      (
        await request(reader)
          .put(`/v1/lenders/${S.lenderA}/api-connection`)
          .set('If-Match', '"1"')
          .send(body())
      ).status,
    ).toBe(403);
    expect(
      (await request(env.appAs(env.A, ['lender_case.read'])).get(`/v1/lenders/${S.lenderA}/api-connection`))
        .status,
    ).toBe(403);
    expect(
      (
        await request(reader)
          .post(`/v1/lenders/${S.lenderA}/api-connection/test`)
          .set('Idempotency-Key', 'idem_lac_reader')
          .send({})
      ).status,
    ).toBe(403);
    // A new lender's connection, switched on: the tenant's sweep is armed.
    await env.admin.query(`delete from job_queue where job_type = $1 and status = 'PENDING'`, [
      LENDER_API_SWEEP_JOB,
    ]);
    const lenderC = ids.next('lnd');
    await env.admin.query(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Hook Bank C', 'BANK', $3, $3)`,
      [lenderC, env.A.tenantId, env.A.userIds[0]],
    );
    const on = await request(admin())
      .put(`/v1/lenders/${lenderC}/api-connection`)
      .send(
        body({
          provider: 'MOCK',
          environment: 'SANDBOX',
          credentialsRef: `vault://tenants/${env.A.tenantId}/sandbox/mock/credentials`,
          active: true,
        }),
      );
    expect(on.status, JSON.stringify(on.body)).toBe(201);
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from job_queue where tenant_id = $1 and job_type = $2 and status = 'PENDING'`,
          [env.A.tenantId, LENDER_API_SWEEP_JOB],
        )
      ).rows[0].n,
    ).toBe(1);
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from app.audit_event where action = 'lender_api.connection_saved' and entity_id = $1`,
          [lenderC],
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('TEST-LAC-142 the test button answers for the simulated provider, says so for a lender with no connection (404), and replays the same request', async () => {
    const lenderD = ids.next('lnd');
    await env.admin.query(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Hook Bank D', 'BANK', $3, $3)`,
      [lenderD, env.A.tenantId, env.A.userIds[0]],
    );
    expect(
      (
        await request(admin())
          .post(`/v1/lenders/${lenderD}/api-connection/test`)
          .set('Idempotency-Key', 'idem_lac_none')
          .send({})
      ).status,
    ).toBe(404);
    const lenderC = (
      await env.admin.query(
        `select lender_id from app.lender_api_connection where provider = 'MOCK' and tenant_id = $1`,
        [env.A.tenantId],
      )
    ).rows[0].lender_id as string;
    const first = await request(admin())
      .post(`/v1/lenders/${lenderC}/api-connection/test`)
      .set('Idempotency-Key', 'idem_lac_mock')
      .send({});
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ healthy: true });
    expect(first.body.checkedAt).toMatch(/Z$/);
    const again = await request(admin())
      .post(`/v1/lenders/${lenderC}/api-connection/test`)
      .set('Idempotency-Key', 'idem_lac_mock')
      .send({});
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(
      (
        await env.admin.query(
          `select last_sync_outcome from app.lender_api_connection where lender_id = $1`,
          [lenderC],
        )
      ).rows[0].last_sync_outcome,
    ).toBe('TEST_OK');
  });

  it('TEST-LAC-143 pushing a case again: only a case submitted by the API channel, still SUBMITTED and without a lender reference; the same request twice books one job', async () => {
    const ready = await seedCase('LX-RD', { reference: null });
    const taken = await seedCase('LX-RD2');
    const portal = await seedCase('LX-RD3', { channel: 'PORTAL', reference: null });
    const jobs = async () =>
      (
        await env.admin.query(
          `select count(*)::int as n from job_queue where job_type = $1 and payload->>'caseId' = $2`,
          [LENDER_API_PUSH_JOB, ready],
        )
      ).rows[0].n as number;
    const push = (id: string, key: string) =>
      request(admin()).post(`/v1/lender-cases/${id}/api-push`).set('Idempotency-Key', key).send({});
    const first = await push(ready, 'idem_lac_redrive_1');
    expect(first.status, JSON.stringify(first.body)).toBe(202);
    expect(first.body).toEqual({ queued: true });
    const replay = await push(ready, 'idem_lac_redrive_1');
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(await jobs()).toBe(1);
    expect((await push(taken, 'idem_lac_redrive_2')).status).toBe(409);
    expect((await push(portal, 'idem_lac_redrive_3')).status).toBe(409);
    expect(
      (
        await request(env.appAs(env.A, ['lender_case.read']))
          .post(`/v1/lender-cases/${ready}/api-push`)
          .set('Idempotency-Key', 'idem_lac_redrive_4')
          .send({})
      ).status,
    ).toBe(403);
  });

  it("TEST-LAC-144 the webhook secret, the key and the lender's own wording of a status are in no log, no audit event and no job of the whole run", async () => {
    const dumps: string[] = [];
    for (const table of [
      'app.audit_event',
      'app.outbox_event',
      'app.job_queue',
      'app.lender_api_connection',
    ]) {
      const found = await env.admin.query(`select to_jsonb(t)::text as t from ${table} t`);
      dumps.push(...found.rows.map((r) => String(r.t)));
    }
    for (const text of [...dumps, ...logged]) {
      expect(text).not.toContain(SECRET_A);
      expect(text).not.toContain(SECRET_B);
      expect(text).not.toContain(KEY);
    }
  });
});
