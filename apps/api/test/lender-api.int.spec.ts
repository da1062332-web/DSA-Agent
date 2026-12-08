// P4-11 the lender API connector against a real database and the production routes and ports: a case submitted by the API channel is pushed to the
// lender (the lender is a scripted fetch behind the real adapter, port and registry), a push that fails is tried again and then stays failed, a refusal
// is recorded once, and a status the lender reports moves the case through the same service a person's click uses. Synthetic data only.
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import request from 'supertest';
import type { DomainEventEnvelope, PermissionCode, RequestContext } from '@dsa/contracts';
import { createIdGenerator } from '@dsa/kernel';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { applyLenderUpdate, lenderApiContext } from '../src/modules/integrations/lender-api/apply-update';
import { findLenderConnectionById } from '../src/modules/integrations/lender-api/connection-store';
import {
  LENDER_API_PUSH_JOB,
  bookPush,
  createLenderApiPushHandler,
  createLenderApiPushSubscriber,
} from '../src/modules/integrations/lender-api/push';
import { createLenderApiPort } from '../src/modules/integrations/lender-api-port';
import {
  LenderRestAdapter,
  type LenderFetch,
} from '../src/modules/integrations/providers/lender-rest-adapter';
import { DevelopmentVaultAdapter } from '../src/modules/integrations/vault-port';
import { globalJobQueue } from '../src/modules/platform/job-queue';
import { seedFeeDisclosure } from './support/fee-disclosure';

const ids = createIdGenerator();
const sha = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex');
const API_KEY = 'lender-api-key-synthetic-live-0001';
const WEBHOOK_SECRET = 'lender-webhook-secret-synthetic-0001';
const PAN = Buffer.from('%PDF-1.4 synthetic PAN card for a test applicant');
const BANK = Buffer.from('%PDF-1.4 synthetic bank statement, Jan to Jun');

class MemoryStore {
  readonly files = new Map<string, Buffer>();
  async put(tenantId: string, name: string, bytes: Buffer): Promise<string> {
    const key = `${tenantId}/${name}`;
    this.files.set(key, bytes);
    return key;
  }
  async get(_tenantId: string, key: string): Promise<Buffer | null> {
    return this.files.get(key) ?? null;
  }
}
const store = new MemoryStore();

// The scripted lender.
interface LenderCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}
const lender: {
  calls: LenderCall[];
  push: Array<{ status: number; body?: unknown } | Error>;
  status: { status: number; body?: unknown };
} = {
  calls: [],
  push: [],
  status: { status: 200, body: { status: 'Approved' } },
};
const fetchImpl: LenderFetch = async (url, init) => {
  lender.calls.push({ url, method: init.method, headers: init.headers, body: init.body });
  if (init.method === 'POST') {
    const next = lender.push.shift() ?? { status: 201, body: { reference: 'LX-991', status: 'Received' } };
    if (next instanceof Error) throw next;
    return { status: next.status, text: async () => JSON.stringify(next.body ?? {}) };
  }
  return { status: lender.status.status, text: async () => JSON.stringify(lender.status.body ?? {}) };
};

let env: IsolationEnv;
const S = {
  lenderId: '',
  versionId: '',
  empanelmentId: '',
  appId: '',
  customerId: '',
  caseId: '',
  connectionId: '',
};
const OPS: PermissionCode[] = ['lender_case.submit', 'lender_case.read', 'application.read'];
const ops = () => env.appAs(env.A, OPS);
const ctxOf = (tenantId = env.A.tenantId, correlation = 'corr_lender_int'): RequestContext =>
  lenderApiContext(tenantId, correlation);
const logged: string[] = [];
const spies: Array<ReturnType<typeof vi.spyOn>> = [];

beforeAll(async () => {
  env = await startIsolationEnv({ documentStore: store });
  const t = env.A;
  const u = t.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  const vault = new DevelopmentVaultAdapter();
  const ref = `vault://tenants/${t.tenantId}/sandbox/lender-x/credentials`;
  vault.setSecret(ref, { apiKey: API_KEY, apiSecret: WEBHOOK_SECRET });
  const registry = new IntegrationRegistry(vault, { nodeEnv: () => 'test' });
  registry.registerAdapter(new LenderRestAdapter({ fetchImpl }));
  env.deps.lenderApiPort = createLenderApiPort({ registry });
  globalJobQueue.registerHandler(LENDER_API_PUSH_JOB, createLenderApiPushHandler(env.deps));

  S.lenderId = ids.next('lnd');
  const productId = ids.next('prd');
  S.versionId = ids.next('prv');
  S.empanelmentId = ids.next('emp');
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, reason_map, created_by, updated_by) values ($1, $2, 'Lender X Bank', 'BANK', $3::jsonb, $4, $4)`,
    [S.lenderId, t.tenantId, JSON.stringify([{ lenderReason: 'Income too low', reasonCode: 'INCOME' }]), u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by) values ($1, $2, $3, 'LX PL', 'PL', '{SALARIED}', false, $4, $4)`,
    [productId, t.tenantId, S.lenderId, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency, tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, $4)`,
    [S.versionId, t.tenantId, productId, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status, created_by, updated_by)
     values ($1, $2, $3, $4, 'DSA-LX', daterange(current_date - 30, current_date + 365), '{PL}', 'ACTIVE', $5, $5)`,
    [S.empanelmentId, t.tenantId, t.orgId, S.lenderId, u],
  );
  S.customerId = ids.next('cust');
  S.appId = ids.next('app');
  const party = ids.next('pty');
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by) values ($1, $2, 'INDIVIDUAL', 'Lender Customer', $3, $4, $4)`,
    [S.customerId, t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', 500000.00, 36, 'SALARIED', 'DRAFT', $5, $5, $5)`,
    [S.appId, t.tenantId, t.branchId, S.customerId, u],
  );
  await q(
    `insert into app.application_party (id, tenant_id, application_id, customer_id, role, party_type, created_by) values ($1, $2, $3, $4, 'PRIMARY', 'INDIVIDUAL', $5)`,
    [party, t.tenantId, S.appId, S.customerId, u],
  );
  // RBI 101N (migration 0174): the customer was shown this lender's rate and fees, so the case may be submitted.
  await seedFeeDisclosure(env.admin, t.tenantId, S.appId, S.lenderId);
  for (const [type, bytes] of [
    ['PAN', PAN],
    ['BANK_STATEMENT', BANK],
  ] as const) {
    const item = ids.next('chk');
    const doc = ids.next('doc');
    const version = ids.next('dvr');
    const key = await store.put(t.tenantId, `${version}.pdf`, bytes);
    await q(
      `insert into app.checklist_item (id, tenant_id, application_id, party_id, document_type_code, mandatory, status, source_decision_id, reviewed_by, reviewed_at, created_by, updated_by)
       values ($1, $2, $3, $4, $5, true, 'ACCEPTED', 'dec_lender_int', $6, now(), $6, $6)`,
      [item, t.tenantId, S.appId, party, type, u],
    );
    await q(
      `insert into app.document (id, tenant_id, owner_type, owner_id, application_id, checklist_item_id, document_type_code, created_by, updated_by) values ($1, $2, 'PARTY', $3, $4, $5, $6, $7, $7)`,
      [doc, t.tenantId, party, S.appId, item, type, u],
    );
    await q(
      `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes, detected_mime, scan_status, review_status, uploaded_by, uploaded_via, created_at)
       values ($1, $2, $3, 1, $4, $5, $6, $7, 'application/pdf', 'CLEAN', 'ACCEPTED', $8, 'STAFF', now() - interval '1 hour')`,
      [version, t.tenantId, doc, key, `${type.toLowerCase()}.pdf`, sha(bytes), bytes.length, u],
    );
    await q(`update app.document set current_version_id = $2 where id = $1`, [doc, version]);
    await q(`update app.checklist_item set document_id = $2 where id = $1`, [item, doc]);
  }
  await q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
     values ($1, $2, 'CUSTOMER', $3, 'SHARE_WITH_LENDER', $4, 'V1.0', 'IN_PERSON', $5, now())`,
    [ids.next('cnst'), t.tenantId, S.customerId, S.lenderId, u],
  );
  S.connectionId = ids.next('lac');
  await q(
    `insert into app.lender_api_connection (id, tenant_id, lender_id, provider, environment, credentials_ref, config, status_map, webhook_path_id, active, created_by, updated_by)
     values ($1, $2, $3, 'LENDER_REST', 'SANDBOX', $4, '{"apiEndpoint":"https://api.lender-x.example.test"}'::jsonb, $5::jsonb, $6, true, $7, $7)`,
    [
      S.connectionId,
      t.tenantId,
      S.lenderId,
      ref,
      JSON.stringify({
        Received: 'SUBMITTED',
        'In Process': 'UNDER_PROCESSING',
        'Query Raised': 'QUERY_RAISED',
        Approved: 'SANCTIONED',
        Declined: 'REJECTED',
        Disbursed: 'DISBURSED',
      }),
      `lw_${'a'.repeat(30)}`,
      u,
    ],
  );
  const created = await request(ops())
    .post(`/v1/applications/${S.appId}/lender-cases`)
    .send({ lenderId: S.lenderId, productVersionId: S.versionId, empanelmentId: S.empanelmentId });
  if (created.status !== 201) throw new Error(`lender case: ${JSON.stringify(created.body)}`);
  S.caseId = created.body.id;
  const built = await request(ops()).post(`/v1/lender-cases/${S.caseId}/package`).send({ freeze: true });
  if (built.status !== 200) throw new Error(`package: ${JSON.stringify(built.body)}`);
}, 300_000);

afterAll(async () => {
  await env?.stop();
});

beforeEach(() => {
  lender.calls = [];
  lender.push = [];
  lender.status = { status: 200, body: { status: 'Approved' } };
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

const caseRow = async () =>
  (
    await env.admin.query(
      `select status, lender_reference, status_source, lock_version, decline_reason_code from app.lender_case where id = $1`,
      [S.caseId],
    )
  ).rows[0]!;
const connection = async () =>
  (
    await env.admin.query(
      `select last_sync_outcome, last_sync_at, active from app.lender_api_connection where id = $1`,
      [S.connectionId],
    )
  ).rows[0]!;
const history = async () =>
  (
    await env.admin.query(
      `select from_status, to_status, status_source, reason_text from app.lender_case_status_history where lender_case_id = $1 order by occurred_at, id`,
      [S.caseId],
    )
  ).rows;
const auditActions = async (like = 'lender_api.%') =>
  (
    await env.admin.query(
      `select action, after from app.audit_event where action like $1 and (entity_id = $2 or entity_id = $3) order by occurred_at, id`,
      [like, S.caseId, S.lenderId],
    )
  ).rows;
const job = async (nonce = '') => {
  const id = `job_lap_${createHash('sha256').update(`${S.caseId}:${nonce}`).digest('hex').slice(0, 32)}`;
  return (await env.admin.query(`select id, status, attempts, last_error from job_queue where id = $1`, [id]))
    .rows[0];
};
const runJob = async (nonce = '') => {
  const j = await job(nonce);
  await env.admin.query(`update job_queue set run_at = now() where id = $1`, [j!.id]);
  await env.deps.txRunner.withTenantTx(ctxOf(), (tx) => globalJobQueue.processJob(tx, j!.id as string));
  return job(nonce);
};
const book = async (nonce: string) =>
  env.deps.txRunner.withTenantTx(ctxOf(), (tx) => bookPush(env.deps, tx, env.A.tenantId, S.caseId, nonce));

describe('P4-11 pushing a submitted case to the lender', () => {
  it('TEST-LAC-100 a case submitted by the API channel books exactly one push job, even if the event is delivered twice; any other channel books none', async () => {
    const res = await request(ops())
      .post(`/v1/lender-cases/${S.caseId}/submission`)
      .set('Idempotency-Key', 'idem_lender_int_submit')
      .send({ channel: 'API' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const event = (
      await env.admin.query(
        `select id, payload from outbox_event where event_type = 'lender_case.submitted' and payload->>'lenderCaseId' = $1`,
        [S.caseId],
      )
    ).rows[0]!;
    expect(event.payload).toMatchObject({ channel: 'API' });
    const envelope = (channel: string) =>
      ({
        id: event.id,
        type: 'lender_case.submitted',
        data: { ...event.payload, channel },
        subject: { type: 'LENDER_CASE', id: S.caseId },
      }) as unknown as DomainEventEnvelope;
    const subscriber = createLenderApiPushSubscriber(env.deps);
    await subscriber(ctxOf(), envelope('PORTAL'));
    expect(await job()).toBeUndefined();
    await subscriber(ctxOf(), envelope('API'));
    await subscriber(ctxOf(), envelope('API'));
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from job_queue where job_type = $1 and payload->>'caseId' = $2`,
          [LENDER_API_PUSH_JOB, S.caseId],
        )
      ).rows[0]!.n,
    ).toBe(1);
    expect(await job()).toMatchObject({ status: 'PENDING', attempts: 0 });
    expect(await caseRow()).toMatchObject({ status: 'SUBMITTED', lender_reference: null });
  });

  it('TEST-LAC-101 a lender that does not answer is tried again, with the same idempotency key, and after three attempts the job stays FAILED with the case untouched', async () => {
    lender.push = [{ status: 503 }, new Error('socket closed'), { status: 502 }];
    for (let attempt = 1; attempt <= 3; attempt++) {
      const j = await runJob();
      expect(j, `attempt ${attempt}`).toMatchObject({ status: 'FAILED', attempts: attempt });
      expect(String(j!.last_error)).toMatch(/did not answer/);
    }
    // The queue gives up after three: a fourth run does nothing.
    await env.admin.query(`update job_queue set run_at = now() where id = $1`, [(await job())!.id]);
    expect(
      await env.deps.txRunner.withTenantTx(ctxOf(), (tx) =>
        globalJobQueue.processJob(tx, String(lenderJobId(''))),
      ),
    ).toBe(false);
    const pushes = lender.calls.filter((c) => c.method === 'POST');
    expect(pushes).toHaveLength(3);
    expect(new Set(pushes.map((c) => c.headers['idempotency-key']))).toEqual(new Set([`push-${S.caseId}-1`]));
    expect(await caseRow()).toMatchObject({ status: 'SUBMITTED', lender_reference: null });
    expect((await auditActions()).map((a) => a.action)).not.toContain('lender_api.pushed');
  });

  it('TEST-LAC-102 a lender that is busy is tried again; a lender that refuses the case, a credential it does not accept, or a connection that is switched off is recorded once and the job finishes', async () => {
    await book('busy');
    lender.push = [{ status: 429 }];
    expect(await runJob('busy')).toMatchObject({ status: 'FAILED', attempts: 1 });
    expect(String((await job('busy'))!.last_error)).toMatch(/busy/);

    await book('refused');
    lender.push = [{ status: 422, body: { error: 'nope' } }];
    expect(await runJob('refused')).toMatchObject({ status: 'COMPLETED' });
    await book('auth');
    lender.push = [{ status: 401 }];
    expect(await runJob('auth')).toMatchObject({ status: 'COMPLETED' });
    const refusals = (await auditActions('lender_api.push_refused')).map((a) => a.after.reason);
    expect(refusals).toEqual(['REJECTED_BY_LENDER', 'AUTHORISATION_REJECTED']);
    expect((await connection()).last_sync_outcome).toBe('FAILED');
    expect(await caseRow()).toMatchObject({ status: 'SUBMITTED', lender_reference: null });

    await env.admin.query(`update app.lender_api_connection set active = false where id = $1`, [
      S.connectionId,
    ]);
    await book('off');
    const before = lender.calls.length;
    expect(await runJob('off')).toMatchObject({ status: 'COMPLETED' });
    expect(lender.calls.length).toBe(before);
    expect((await auditActions('lender_api.push_skipped')).map((a) => a.after.reason)).toEqual([
      'NO_ACTIVE_CONNECTION',
    ]);
    await env.admin.query(`update app.lender_api_connection set active = true where id = $1`, [
      S.connectionId,
    ]);
  });

  it('TEST-LAC-103 an accepted push sends the frozen package (both documents, hash checked), records the lender reference on the case and says so in the trail', async () => {
    await book('ok');
    lender.push = [{ status: 201, body: { reference: 'LX-991', status: 'Received' } }];
    expect(await runJob('ok')).toMatchObject({ status: 'COMPLETED' });
    const push = lender.calls.find((c) => c.method === 'POST')!;
    expect(push.url).toBe('https://api.lender-x.example.test/v1/cases');
    expect(push.headers.authorization).toBe(`Bearer ${API_KEY}`);
    const body = JSON.parse(push.body!) as {
      caseReference: string;
      attemptNo: number;
      productCategory: string;
      package: { fileName: string; sha256: string; contentBase64: string };
    };
    expect(body).toMatchObject({ caseReference: S.caseId, attemptNo: 1, productCategory: 'PL' });
    const zip = Buffer.from(body.package.contentBase64, 'base64');
    expect(sha(zip)).toBe(body.package.sha256);
    const files = unzipSync(new Uint8Array(zip));
    expect(Object.keys(files).sort()).toEqual(['1_BANK_STATEMENT.pdf', '2_PAN.pdf']);
    expect(sha(files['1_BANK_STATEMENT.pdf']!)).toBe(sha(BANK));
    expect(sha(files['2_PAN.pdf']!)).toBe(sha(PAN));
    expect(await caseRow()).toMatchObject({
      status: 'SUBMITTED',
      lender_reference: 'LX-991',
      status_source: 'LENDER_API',
    });
    expect((await history()).at(-1)).toMatchObject({ to_status: 'SUBMITTED', status_source: 'LENDER_API' });
    expect((await auditActions('lender_api.pushed'))[0]!.after).toMatchObject({
      provider: 'LENDER_REST',
      lenderReference: 'LX-991',
    });
    expect(await connection()).toMatchObject({ last_sync_outcome: 'PUSHED' });
    expect((await connection()).last_sync_at).toBeTruthy();
  });

  it("TEST-LAC-104 another tenant's call never reaches this lender: no connection is found, nothing is sent", async () => {
    const before = lender.calls.length;
    const outcome = await env.deps.txRunner.withTenantTx(ctxOf(env.B.tenantId), (tx) =>
      env.deps.lenderApiPort!.pushCase(tx, ctxOf(env.B.tenantId), S.lenderId, {
        caseReference: S.caseId,
        attemptNo: 1,
        productCategory: 'PL',
        packageSha256: 'a'.repeat(64),
        packageFileName: 'x.zip',
        packageZip: new Uint8Array([1, 2, 3]),
        correlationId: 'corr_b',
      }),
    );
    expect(outcome).toEqual({ kind: 'REFUSED', provider: null, reason: 'NO_ACTIVE_CONNECTION' });
    expect(
      await env.deps.txRunner.withTenantTx(ctxOf(env.B.tenantId), (tx) =>
        env.deps.lenderApiPort!.isConfigured(tx, ctxOf(env.B.tenantId), S.lenderId),
      ),
    ).toBe(false);
    expect(lender.calls.length).toBe(before);
    // And a connection that cannot be read as this tenant's is not served to anyone.
    const row = await env.deps.txRunner.withTenantTx(ctxOf(env.B.tenantId), (tx) =>
      findLenderConnectionById(tx, env.B.tenantId, S.connectionId),
    );
    expect(row).toBeNull();
  });
});

describe('P4-11 the lender reports a status', () => {
  const update = async (over: {
    lenderStatus: string;
    reasonText?: string | null;
    query?: { text: string; dueDate: string | null } | null;
    reference?: string;
  }) =>
    env.deps.txRunner.withTenantTx(ctxOf(), async (tx) => {
      const row = (await findLenderConnectionById(tx, env.A.tenantId, S.connectionId))!;
      return applyLenderUpdate(env.deps, tx, ctxOf(), {
        connection: row,
        lenderReference: over.reference ?? 'LX-991',
        lenderStatus: over.lenderStatus,
        reasonText: over.reasonText ?? null,
        query: over.query ?? null,
        via: 'WEBHOOK',
      });
    });

  it("TEST-LAC-110 the lender's word is mapped through the status map and moves the case the way a person's click would; the same word again changes nothing", async () => {
    expect(await update({ lenderStatus: 'In Process' })).toBe('APPLIED');
    expect(await caseRow()).toMatchObject({ status: 'UNDER_PROCESSING', status_source: 'LENDER_API' });
    const rows = await history();
    expect(rows.at(-1)).toMatchObject({
      from_status: 'SUBMITTED',
      to_status: 'UNDER_PROCESSING',
      status_source: 'LENDER_API',
    });
    const count = rows.length;
    expect(await update({ lenderStatus: ' in process ' })).toBe('NO_CHANGE');
    expect((await history()).length).toBe(count);
    expect((await connection()).last_sync_outcome).toBe('NO_CHANGE');
    // The audit trail and the outbox are those of the case service.
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from app.audit_event where action = 'lender_case.update_status' and entity_id = $1`,
          [S.caseId],
        )
      ).rows[0]!.n,
    ).toBeGreaterThan(0);
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from outbox_event where event_type = 'lender_case.state_changed' and payload->>'lenderCaseId' = $1 and payload->>'toStatus' = 'UNDER_PROCESSING'`,
          [S.caseId],
        )
      ).rows[0]!.n,
    ).toBe(1);
  });

  it('TEST-LAC-111 a word the map does not know, and a reference no case carries, change nothing and are recorded', async () => {
    const before = await caseRow();
    expect(await update({ lenderStatus: 'Mystery' })).toBe('UNMAPPED_STATUS');
    expect(await update({ lenderStatus: 'Approved', reference: 'NO-SUCH-REF' })).toBe('UNMATCHED_REFERENCE');
    expect(await caseRow()).toEqual(before);
    const actions = (await auditActions()).map((a) => a.action);
    expect(actions).toContain('lender_api.status_unmapped');
    expect(actions).toContain('lender_api.reference_unmatched');
    expect((await connection()).last_sync_outcome).toBe('FAILED');
  });

  it("TEST-LAC-112 a question from the lender is recorded as a query and becomes a follow-up task for the application's sales owner; a text that looks like an identity number is replaced before it is stored; a repeat adds nothing", async () => {
    const question = {
      text: 'Please send the PAN ABCDE1234F again and the latest utility bill',
      dueDate: '2026-12-20',
    };
    expect(await update({ lenderStatus: 'Query Raised', query: question })).toBe('QUERY_RECORDED');
    expect(await caseRow()).toMatchObject({ status: 'QUERY_RAISED' });
    const queries = (
      await env.admin.query(`select id, text, task_id from app.lender_query where lender_case_id = $1`, [
        S.caseId,
      ])
    ).rows;
    expect(queries).toHaveLength(1);
    expect(String(queries[0]!.text)).not.toContain('ABCDE1234F');
    expect(String(queries[0]!.text)).toMatch(/withheld/);
    expect(queries[0]!.task_id).toBeTruthy();
    const task = (
      await env.admin.query(
        `select owner_user_id, type, title, linked_type, linked_id from app.task where id = $1`,
        [queries[0]!.task_id],
      )
    ).rows[0]!;
    expect(task).toMatchObject({
      owner_user_id: env.A.userIds[0],
      type: 'LENDER_QUERY',
      linked_type: 'LENDER_CASE',
      linked_id: S.caseId,
    });
    expect(String(task.title)).not.toContain('ABCDE1234F');
    // A poll that reads the same question again does not raise a second one.
    expect(await update({ lenderStatus: 'Query Raised', query: question })).toBe('NO_CHANGE');
    expect(
      (
        await env.admin.query(`select count(*)::int as n from app.lender_query where lender_case_id = $1`, [
          S.caseId,
        ])
      ).rows[0]!.n,
    ).toBe(1);
  });

  it('TEST-LAC-113 a move the state machine refuses is logged with both statuses and not applied', async () => {
    // QUERY_RAISED to UNDER_PROCESSING is not a legal move: the lender disagrees with our record.
    const before = await caseRow();
    const count = (await history()).length;
    expect(await update({ lenderStatus: 'In Process' })).toBe('REFUSED_TRANSITION');
    expect(await caseRow()).toEqual(before);
    expect((await history()).length).toBe(count);
    const refused = (await auditActions('lender_api.transition_refused')).at(-1)!;
    expect(refused.after).toMatchObject({
      fromStatus: 'QUERY_RAISED',
      toStatus: 'UNDER_PROCESSING',
      code: 'INVALID_TRANSITION',
    });
    expect((await connection()).last_sync_outcome).toBe('FAILED');
  });

  it("TEST-LAC-114 a rejection takes its normalised reason from the lender's own wording through the lender's reason map, and rolls the application up", async () => {
    expect(await update({ lenderStatus: 'Declined', reasonText: 'Income too low' })).toBe('APPLIED');
    expect(await caseRow()).toMatchObject({
      status: 'REJECTED',
      status_source: 'LENDER_API',
      decline_reason_code: 'INCOME',
    });
    expect((await history()).at(-1)).toMatchObject({
      from_status: 'QUERY_RAISED',
      to_status: 'REJECTED',
      status_source: 'LENDER_API',
      reason_text: 'Income too low',
    });
    expect(
      (await env.admin.query(`select status from app.loan_application where id = $1`, [S.appId])).rows[0]!
        .status,
    ).toBe('REJECTED');
    // A closed case is not re-opened by the lender: the move is refused and recorded.
    expect(await update({ lenderStatus: 'In Process' })).toBe('REFUSED_TRANSITION');
    expect(await caseRow()).toMatchObject({ status: 'REJECTED' });
  });

  it("TEST-LAC-115 the lender's key, its webhook secret and the package are in no audit event, outbox event, job or log of the whole run", async () => {
    const dumps: string[] = [];
    for (const table of [
      'app.audit_event',
      'app.outbox_event',
      'app.job_queue',
      'app.lender_case_status_history',
      'app.lender_query',
      'app.lender_api_connection',
    ]) {
      const found = await env.admin.query(`select to_jsonb(t)::text as t from ${table} t`);
      dumps.push(...found.rows.map((r) => String(r.t)));
    }
    expect(dumps.length).toBeGreaterThan(0);

    for (const text of [...dumps, ...logged]) {
      expect(text).not.toContain(API_KEY);
      expect(text).not.toContain(WEBHOOK_SECRET);
      expect(text).not.toContain('contentBase64');
    }
  });
});

function lenderJobId(nonce: string): string {
  return `job_lap_${createHash('sha256').update(`${S.caseId}:${nonce}`).digest('hex').slice(0, 32)}`;
}
