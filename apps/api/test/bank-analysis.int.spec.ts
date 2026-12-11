// P4-15 TEST-BANK-INT: bank-statement analysis (checklist 7.4) against a real database with the production wiring and the simulated
// MOCK_BANKING provider. Owner: Vaibhav. Synthetic data only. Covers the POST and GET rules, the signed webhook (through the existing
// inbound endpoint and the outbox relay) and the poll job.
import crypto from 'node:crypto';
import type { PermissionCode, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import {
  BANK_ANALYSIS_MAX_POLL_ROUNDS,
  BANK_ANALYSIS_POLL_JOB,
  createBankAnalysisPollHandler,
  createBankAnalysisWebhookSubscriber,
} from '../src/modules/origination/applications/bank-analyses';
import { OutboxRelay } from '../src/modules/platform/outbox-relay';

let env: IsolationEnv;
const SIGNING = 'synthetic-bank-provider-signing-secret';
const RUN: PermissionCode[] = ['bank_analysis.run'];
const READ: PermissionCode[] = ['bank_analysis.read'];
const key = (l: string) => `bsa_${l}_${Math.random().toString(36).slice(2, 10)}`;
const FULL_ACCOUNT = '501009876543';

let A = '';
let B = '';
const APP_A = 'app_bsa_int_a';
const APP_A2 = 'app_bsa_int_a2';
const APP_B = 'app_bsa_int_b';

const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

async function application(t: IsolationEnv['A'], appId: string, customerId: string) {
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Borrower', $3, $4, $4)`,
    [customerId, t.tenantId, t.branchId, t.userIds[0]],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                       sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'HL', 3750000.00, 'SALARIED', $5, $5, $5)`,
    [appId, t.tenantId, t.branchId, customerId, t.userIds[0]],
  );
}

async function version(
  t: IsolationEnv['A'],
  id: string,
  appId: string,
  type = 'BANK_STATEMENT',
  scan = 'CLEAN',
) {
  await q(
    `insert into app.document (id, tenant_id, owner_type, owner_id, application_id, document_type_code, created_by, updated_by)
     values ($1, $2, 'APPLICATION', $3, $3, $4, $5, $5)`,
    [`doc_${id}`, t.tenantId, appId, type, t.userIds[0]],
  );
  await q(
    `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes,
                                       detected_mime, scan_status, uploaded_by, uploaded_via)
     values ($1, $2, $3, 1, $4, 'statement.pdf', $5, 1024, 'application/pdf', $6, $7, 'STAFF')`,
    [
      id,
      t.tenantId,
      `doc_${id}`,
      `k/${id}`,
      crypto.createHash('sha256').update(id).digest('hex'),
      scan,
      t.userIds[0],
    ],
  );
}

const consent = (t: IsolationEnv['A'], id: string, customerId: string) =>
  q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
     values ($1, $2, 'CUSTOMER', $3, 'BANK_STATEMENT_ANALYSIS', 'N-2026.1', 'IN_PERSON', $4, now())`,
    [id, t.tenantId, customerId, t.userIds[0]],
  );

const setProvider = (config: Record<string, unknown>) =>
  q(
    `update app.integration_connection set config = $2::jsonb where tenant_id = $1 and provider = 'MOCK_BANKING'`,
    [A, JSON.stringify(config)],
  );

const post = (app: ReturnType<IsolationEnv['appAs']>, appId: string, ids: string[], k = key('post')) =>
  request(app)
    .post(`/v1/applications/${appId}/bank-analyses`)
    .set('Idempotency-Key', k)
    .send({ documentVersionIds: ids });

const serviceCtx = (tenantId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:test',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: 'corr_bsa_test',
  now: new Date(),
});

const runPoll = (analysisId: string, round = 1) =>
  env.deps.txRunner.withTenantTx(serviceCtx(A), (tx) =>
    createBankAnalysisPollHandler(env.deps)(tx, A, { analysisId, round }),
  );

const row = async (id: string) =>
  (await q(`select * from app.bank_statement_analysis where id = $1`, [id])).rows[0];

function webhook(report: unknown, opts: { ts?: number; id?: string; secret?: string } = {}) {
  const raw = JSON.stringify(report);
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const sig = `v1=${crypto
    .createHmac('sha256', opts.secret ?? SIGNING)
    .update(`${ts}.${raw}`)
    .digest('hex')}`;
  return request(env.anonymousApp())
    .post('/public/v1/webhooks/mock_banking/cpi_bsa_1')
    .set('Content-Type', 'application/json')
    .set('X-Webhook-Id', opts.id ?? `whk_${crypto.randomUUID()}`)
    .set('X-Webhook-Timestamp', String(ts))
    .set('X-Webhook-Signature', sig)
    .send(raw);
}

/** Publishes the waiting outbox events of tenant A to the bank-analysis subscriber only, as the relay does. */
async function relay() {
  const r = new OutboxRelay({
    txRunner: env.deps.txRunner,
    subscribers: [createBankAnalysisWebhookSubscriber(env.deps)],
  });
  const waiting = await q(
    `select id from app.outbox_event where tenant_id = $1 and event_type = 'integration.webhook_received' and published_at is null`,
    [A],
  );
  for (const e of waiting.rows) await r.publishOne(A, e.id);
}

const done = (reference: string, accountNumber = FULL_ACCOUNT) => ({
  reference,
  state: 'DONE',
  report: {
    accountNumber,
    from: '2026-05-01',
    to: '2026-10-31',
    averageBalance: '42300.00',
    averageSalary: '85000.00',
    emiDebits: '12500.00',
    bounces: 3,
    cashDepositPercent: 7.5,
  },
});

beforeAll(async () => {
  env = await startIsolationEnv();
  A = env.A.tenantId;
  B = env.B.tenantId;
  await application(env.A, APP_A, 'cust_bsa_a');
  await application(env.A, APP_A2, 'cust_bsa_a2');
  await application(env.B, APP_B, 'cust_bsa_b');
  await version(env.A, 'dvr_bsaok1', APP_A);
  await version(env.A, 'dvr_bsaok2', APP_A);
  await version(env.A, 'dvr_bsaother', APP_A2);
  await version(env.A, 'dvr_bsapay', APP_A, 'SALARY_SLIP');
  await version(env.A, 'dvr_bsadirty', APP_A, 'BANK_STATEMENT', 'PENDING');
  await version(env.A, 'dvr_bsaquar', APP_A, 'BANK_STATEMENT', 'QUARANTINED');
  await version(env.B, 'dvr_bsab', APP_B);
  for (const t of [env.A, env.B]) {
    await q(
      `insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status,
                                                created_by, updated_by)
       values ($1, $2, 'MOCK_BANKING', 'BANKING.ANALYSE', 'SANDBOX', $3, '{}'::jsonb, 'ACTIVE', 'iso', 'iso')`,
      [`itc_bsa_${t.tenantId}`, t.tenantId, `vault://tenants/${t.tenantId}/sandbox/mock_banking/credentials`],
    );
  }
  await q(
    `insert into app.public_entry_index (connection_path_id, tenant_id, provider, connection_id, signing_secret)
     values ('cpi_bsa_1', $1, 'mock_banking', $2, $3)`,
    [A, `itc_bsa_${A}`, SIGNING],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('P4-15 TEST-BANK-INT bank-statement analysis API', () => {
  let analysisId = '';
  let vendorReference = '';

  it('TEST-BANK-INT-01 a role without bank_analysis.run or bank_analysis.read is refused with 403', async () => {
    const other = env.appAs(env.A, ['application.read', 'application.update', 'document.view']);
    expect((await post(other, APP_A, ['dvr_bsaok1'])).status).toBe(403);
    expect((await request(other).get(`/v1/applications/${APP_A}/bank-analyses/latest`)).status).toBe(403);
    // read alone cannot run; run alone cannot read
    expect((await post(env.appAs(env.A, READ), APP_A, ['dvr_bsaok1'])).status).toBe(403);
    expect(
      (await request(env.appAs(env.A, RUN)).get(`/v1/applications/${APP_A}/bank-analyses/latest`)).status,
    ).toBe(403);
  });

  it('TEST-BANK-INT-02 Idempotency-Key is required', async () => {
    const res = await request(env.appAs(env.A, RUN))
      .post(`/v1/applications/${APP_A}/bank-analyses`)
      .send({ documentVersionIds: ['dvr_bsaok1'] });
    expect(res.status).toBe(400);
  });

  it('TEST-BANK-INT-03 without a live BANK_STATEMENT_ANALYSIS consent the request is 422 CONSENT_REQUIRED and nothing is stored', async () => {
    const res = await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok1']);
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    expect((await q(`select count(*)::int as n from app.bank_statement_analysis`)).rows[0].n).toBe(0);
    await consent(env.A, 'cns_bsa_a', 'cust_bsa_a');
    await consent(env.B, 'cns_bsa_b', 'cust_bsa_b');
  });

  it('TEST-BANK-INT-04 a version on another application, of another tenant, or not a bank statement is refused with 422', async () => {
    const app = env.appAs(env.A, RUN);
    for (const [ids, issue] of [
      [['dvr_bsaother'], 'NOT_ON_APPLICATION'],
      [['dvr_bsab'], 'NOT_ON_APPLICATION'],
      [['dvr_nonexistent'], 'NOT_ON_APPLICATION'],
      [['dvr_bsapay'], 'NOT_BANK_STATEMENT'],
    ] as const) {
      const res = await post(app, APP_A, [...ids]);
      expect(res.status, ids[0]).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details[0].issue).toBe(issue);
    }
  });

  it('TEST-BANK-INT-05 an unscanned or quarantined statement is refused with 422 NOT_CLEAN', async () => {
    for (const id of ['dvr_bsadirty', 'dvr_bsaquar']) {
      const res = await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok1', id]);
      expect(res.status, id).toBe(422);
      expect(res.body.error.details).toEqual([{ field: 'documentVersionIds[1]', issue: 'NOT_CLEAN' }]);
    }
  });

  it('TEST-BANK-INT-06 a retryable provider error is 503, stores nothing, and leaves the key usable', async () => {
    await setProvider({ simulateError: 'TIMEOUT' });
    const k = key('retry');
    const res = await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok1', 'dvr_bsaok2'], k);
    expect(res.status, JSON.stringify(res.body)).toBe(503);
    expect(res.body.error.retryable).toBe(true);
    expect((await q(`select count(*)::int as n from app.bank_statement_analysis`)).rows[0].n).toBe(0);
    await setProvider({});
    const again = await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok1', 'dvr_bsaok2'], k);
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    analysisId = again.body.id;
  });

  it('TEST-BANK-INT-07 the submitted analysis is stored with its vendor reference, audit, outbox event and poll job in one go', async () => {
    const r = await row(analysisId);
    expect(r).toMatchObject({
      tenant_id: A,
      application_id: APP_A,
      status: 'SUBMITTED',
      vendor: 'MOCK_BANKING',
      consent_record_id: 'cns_bsa_a',
    });
    expect(r.document_version_ids).toEqual(['dvr_bsaok1', 'dvr_bsaok2']);
    expect(r.vendor_reference).toMatch(/^mbk_/);
    vendorReference = r.vendor_reference;
    const side = await q(
      `select (select count(*)::int from app.outbox_event where event_type = 'bank_analysis.submitted' and payload->>'bankAnalysisId' = $1) as events,
              (select count(*)::int from app.audit_event where action = 'bank_analysis.submitted' and entity_id = $2) as audits,
              (select count(*)::int from app.job_queue where job_type = $3 and payload->>'analysisId' = $1) as jobs`,
      [analysisId, APP_A, BANK_ANALYSIS_POLL_JOB],
    );
    expect(side.rows[0]).toEqual({ events: 1, audits: 1, jobs: 1 });
  });

  it('TEST-BANK-INT-08 the same Idempotency-Key replays the same analysis and adds nothing', async () => {
    const k = key('idem');
    const app = env.appAs(env.A, RUN);
    const first = await post(app, APP_A, ['dvr_bsaok1'], k);
    expect(first.status).toBe(201);
    const replay = await post(app, APP_A, ['dvr_bsaok1'], k);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(
      (await q(`select count(*)::int as n from app.bank_statement_analysis where id = $1`, [first.body.id]))
        .rows[0].n,
    ).toBe(1);
    // The same key with a different body is refused.
    expect((await post(app, APP_A, ['dvr_bsaok2'], k)).status).toBe(422);
  });

  it('TEST-BANK-INT-09 another tenant gets 404 for the application on POST and GET', async () => {
    expect((await post(env.appAs(env.B, RUN), APP_A, ['dvr_bsab'])).status).toBe(404);
    expect(
      (await request(env.appAs(env.B, READ)).get(`/v1/applications/${APP_A}/bank-analyses/latest`)).status,
    ).toBe(404);
  });

  it('TEST-BANK-INT-10 a webhook with a bad signature, an unknown secret, or a stale timestamp is 401 and changes nothing', async () => {
    const report = done(vendorReference);
    expect((await webhook(report, { secret: 'wrong-secret' })).status).toBe(401);
    expect((await webhook(report, { ts: Math.floor(Date.now() / 1000) - 600 })).status).toBe(401);
    expect((await webhook(report, { ts: Math.floor(Date.now() / 1000) + 600 })).status).toBe(401);
    await relay();
    expect((await row(analysisId)).status).toBe('SUBMITTED');
    expect((await q(`select count(*)::int as n from app.inbound_webhook`)).rows[0].n).toBe(0);
  });

  it('TEST-BANK-INT-11 an unrecognised webhook result fails closed: the analysis is unchanged and the rejection is audited', async () => {
    expect((await webhook({ reference: vendorReference, state: 'DONE' })).status).toBe(200);
    await relay();
    expect((await row(analysisId)).status).toBe('SUBMITTED');
    expect(
      (
        await q(
          `select count(*)::int as n from app.audit_event where action = 'bank_analysis.webhook_rejected'`,
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('TEST-BANK-INT-12 a retryable poll error re-queues the next round and never completes the analysis', async () => {
    await setProvider({ simulateError: 'RATE_LIMIT' });
    await runPoll(analysisId);
    expect((await row(analysisId)).status).toBe('SUBMITTED');
    await setProvider({ pollResult: 'PENDING' });
    await runPoll(analysisId);
    expect((await row(analysisId)).status).toBe('SUBMITTED');
    expect(
      (
        await q(
          `select count(*)::int as n from app.job_queue where job_type = $1 and payload->>'analysisId' = $2`,
          [BANK_ANALYSIS_POLL_JOB, analysisId],
        )
      ).rows[0].n,
    ).toBe(3);
    await setProvider({});
  });

  it('TEST-BANK-INT-20 retryable poll errors up to the round limit fail the analysis with PROVIDER_TIMEOUT, never leave it SUBMITTED', async () => {
    const id = (await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok1'])).body.id as string;
    await setProvider({ simulateError: 'RATE_LIMIT' });
    await runPoll(id, BANK_ANALYSIS_MAX_POLL_ROUNDS);
    expect(await row(id)).toMatchObject({ status: 'FAILED', failure_code: 'PROVIDER_TIMEOUT' });
    await setProvider({});
  });

  it('TEST-BANK-INT-13 a signed webhook completes it with paise and the last four digits only; the full number is stored nowhere', async () => {
    const id = `whk_${crypto.randomUUID()}`;
    const res = await webhook(done(vendorReference), { id });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, duplicate: false });
    await relay();
    const r = await row(analysisId);
    expect(r).toMatchObject({
      status: 'COMPLETED',
      avg_balance_paise: '4230000',
      avg_salary_paise: '8500000',
      emi_debits_paise: '1250000',
      bounce_count: 3,
      account_last4: '6543',
    });
    expect(JSON.stringify(r)).not.toContain(FULL_ACCOUNT);
    const leaks = await q(
      `select (select count(*)::int from app.audit_event where after::text like '%' || $1 || '%') as audit,
              (select count(*)::int from app.outbox_event where payload::text like '%' || $1 || '%') as outbox`,
      [FULL_ACCOUNT],
    );
    expect(leaks.rows[0]).toEqual({ audit: 0, outbox: 0 });

    // The same event id again is a duplicate at the endpoint, and a new event with the same result changes nothing.
    expect((await webhook(done(vendorReference), { id })).body.duplicate).toBe(true);
    const lockBefore = r.lock_version;
    expect((await webhook(done(vendorReference, '000000001111'))).status).toBe(200);
    await relay();
    expect((await row(analysisId)).lock_version).toBe(lockBefore);
    expect((await row(analysisId)).account_last4).toBe('6543');
    expect(
      (
        await q(
          `select count(*)::int as n from app.outbox_event where event_type = 'bank_analysis.completed'`,
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('TEST-BANK-INT-14 GET latest returns the summary as money with the last four digits, and no reference, consent or raw data', async () => {
    const res = await request(env.appAs(env.A, READ)).get(`/v1/applications/${APP_A}/bank-analyses/latest`);
    expect(res.status).toBe(200);
    // The latest is the newest analysis on the application (the one from TEST-BANK-INT-08); its shape is the same for every status.
    expect(Object.keys(res.body).sort()).toEqual(
      [
        'applicationId',
        'completedAt',
        'createdAt',
        'documentVersionIds',
        'failureCode',
        'id',
        'reportDocumentId',
        'lockVersion',
        'status',
        'submittedAt',
        'summary',
        'vendor',
      ].sort(),
    );
    expect(JSON.stringify(res.body)).not.toMatch(/mbk_|cns_|501009876543|vendorReference|consent/);
  });

  it('TEST-BANK-INT-15 a permanent poll result fails the analysis with its fixed code; a permanent provider error fails it with PROVIDER_ERROR', async () => {
    const app = env.appAs(env.A, RUN);
    const one = (await post(app, APP_A, ['dvr_bsaok2'])).body.id as string;
    await setProvider({ pollResult: 'FAILED' });
    await runPoll(one);
    expect(await row(one)).toMatchObject({
      status: 'FAILED',
      failure_code: 'PASSWORD_PROTECTED',
      avg_balance_paise: null,
    });

    await setProvider({});
    const two = (await post(app, APP_A, ['dvr_bsaok1', 'dvr_bsaok2'])).body.id as string;
    await setProvider({ simulateError: 'AUTH_FAILURE' });
    await runPoll(two);
    expect(await row(two)).toMatchObject({ status: 'FAILED', failure_code: 'PROVIDER_ERROR' });

    // A finished analysis never changes again, even if the provider later reports success.
    await setProvider({});
    await runPoll(two);
    expect((await row(two)).status).toBe('FAILED');

    const latest = await request(env.appAs(env.A, READ)).get(
      `/v1/applications/${APP_A}/bank-analyses/latest`,
    );
    expect(latest.body).toMatchObject({
      id: two,
      status: 'FAILED',
      failureCode: 'PROVIDER_ERROR',
      summary: null,
    });
  });

  it('TEST-BANK-INT-16 the poll job completes an analysis when the provider has finished', async () => {
    const id = (await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok1'])).body.id as string;
    await runPoll(id);
    const latest = await request(env.appAs(env.A, READ)).get(
      `/v1/applications/${APP_A}/bank-analyses/latest`,
    );
    expect(latest.status).toBe(200);
    expect(latest.body).toMatchObject({
      id,
      status: 'COMPLETED',
      summary: {
        periodFrom: '2026-05-01',
        periodTo: '2026-10-31',
        averageBalance: { amount: '42300.00', currency: 'INR' },
        averageSalary: { amount: '85000.00', currency: 'INR' },
        emiDebits: { amount: '12500.00', currency: 'INR' },
        bounceCount: 3,
        cashDepositShare: '7.50',
        accountLast4: '4567',
      },
    });
  });

  it('TEST-BANK-INT-18 7.6.1 with a ready scanner that calls it clean, the provider PDF is kept as a PROVIDER document and linked', async () => {
    const saved = env.deps.documentScanner;
    env.deps.documentScanner = { scan: async () => ({ clean: true }), ready: async () => true };
    try {
      const id = (await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok2'])).body.id as string;
      await runPoll(id);
      const r = await row(id);
      expect(r.status).toBe('COMPLETED');
      expect(r.report_document_id).toMatch(/^doc_/);
      const doc = await q(
        `select d.document_type_code, d.application_id, v.uploaded_via, v.scan_status, v.detected_mime
           from app.document d join app.document_version v on v.id = d.current_version_id where d.id = $1`,
        [r.report_document_id],
      );
      expect(doc.rows[0]).toEqual({
        document_type_code: 'BANK_ANALYSIS_REPORT',
        application_id: APP_A,
        uploaded_via: 'PROVIDER',
        scan_status: 'CLEAN',
        detected_mime: 'application/pdf',
      });
      const latest = await request(env.appAs(env.A, READ)).get(
        `/v1/applications/${APP_A}/bank-analyses/latest`,
      );
      expect(latest.body).toMatchObject({ id, reportDocumentId: r.report_document_id });
    } finally {
      env.deps.documentScanner = saved;
    }
  });

  it('TEST-BANK-INT-19 7.6.1 without a ready scanner, or when the scanner flags it, no report is kept; the analysis still completes', async () => {
    const saved = env.deps.documentScanner;
    try {
      for (const [scanner, reason] of [
        [{ scan: async () => ({ clean: true }), ready: async () => false }, 'SCANNER_UNAVAILABLE'],
        [{ scan: async () => ({ clean: false }), ready: async () => true }, 'NOT_CLEAN'],
      ] as const) {
        env.deps.documentScanner = scanner;
        const id = (await post(env.appAs(env.A, RUN), APP_A, ['dvr_bsaok1'])).body.id as string;
        await runPoll(id);
        expect(await row(id)).toMatchObject({ status: 'COMPLETED', report_document_id: null });
        const audit = await q(
          `select after->>'reason' as reason from app.audit_event where action = 'bank_analysis.report_not_stored' and after->>'bankAnalysisId' = $1`,
          [id],
        );
        expect(audit.rows).toEqual([{ reason }]);
      }
    } finally {
      env.deps.documentScanner = saved;
    }
  });

  it('TEST-BANK-INT-17 row-level security: tenant B sees no analysis of tenant A through the API role', async () => {
    // Tenant B's own application has no analysis: 204 (nothing to show). Tenant A's application is not B's to see: 404.
    const none = await request(env.appAs(env.B, READ)).get(`/v1/applications/${APP_B}/bank-analyses/latest`);
    expect(none.status).toBe(204);
    expect(none.body).toEqual({});
    expect(
      (await request(env.appAs(env.B, READ)).get(`/v1/applications/${APP_A}/bank-analyses/latest`)).status,
    ).toBe(404);
    const ids = await env.deps.txRunner.withTenantTx(serviceCtx(B), async (tx) => {
      const { sql } = await import('kysely');
      return (await sql<{ id: string }>`select id from app.bank_statement_analysis`.execute(tx)).rows;
    });
    expect(ids).toEqual([]);
  });
});
