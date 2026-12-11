// F-08 TEST-AA-INT: Account Aggregator consent for bank statements, against a real database with the production wiring and the simulated
// MOCK_AA provider. Owner: Vaibhav (built by Bhushan). Synthetic data only. Covers the POST and GET rules, the signed and idempotent callback
// (through the generic inbound endpoint and the outbox relay), the one fetch of an approved consent and its hand-over to the P4-15 analysis.
import crypto from 'node:crypto';
import type { PermissionCode, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import {
  AA_FETCH_JOB,
  createAaConsentWebhookSubscriber,
  runAaFetch,
} from '../src/modules/origination/applications/aa-consents';
import { createBankAnalysisPollHandler } from '../src/modules/origination/applications/bank-analyses';
import { OutboxRelay } from '../src/modules/platform/outbox-relay';

let env: IsolationEnv;
let A = '';
const SIGNING = 'synthetic-aa-provider-signing-secret';
const RUN: PermissionCode[] = ['bank_analysis.run'];
const BOTH: PermissionCode[] = ['bank_analysis.run', 'bank_analysis.read'];
const APP = 'app_aa_int_1';
const APP_NO_MOBILE = 'app_aa_int_2';
const APP_EXP = 'app_aa_int_3';
const APP_REJ = 'app_aa_int_4';
const APP_FAIL = 'app_aa_int_5';
const RANGE = { rangeFrom: '2026-05-01', rangeTo: '2026-10-31' };
const key = (l: string) => `aac_${l}_${Math.random().toString(36).slice(2, 10)}`;

const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

async function application(appId: string, customerId: string, mobile: string | null) {
  const t = env.A;
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Borrower', $3, $4, $4)`,
    [customerId, t.tenantId, t.branchId, t.userIds[0]],
  );
  if (mobile) {
    await q(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by)
       values ($1, $2, $3, 'MOBILE', $4, decode(md5($4), 'hex'), true, 'iso')`,
      [`ccp_${customerId}`, t.tenantId, customerId, mobile],
    );
  }
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                       sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'HL', 3750000.00, 'SALARIED', $5, $5, $5)`,
    [appId, t.tenantId, t.branchId, customerId, t.userIds[0]],
  );
}

const consent = (id: string, customerId: string, purpose = 'BANK_STATEMENT_AA') =>
  q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
     values ($1, $2, 'CUSTOMER', $3, $4, 'N-2026.1', 'IN_PERSON', $5, now())`,
    [id, A, customerId, purpose, env.A.userIds[0]],
  );

const setProvider = (config: Record<string, unknown>) =>
  q(
    `update app.integration_connection set config = $2::jsonb where tenant_id = $1 and provider = 'MOCK_AA'`,
    [A, JSON.stringify(config)],
  );

const post = (appId: string, body: object = RANGE, k = key('post'), codes = RUN) =>
  request(env.appAs(env.A, codes))
    .post(`/v1/applications/${appId}/aa-consents`)
    .set('Idempotency-Key', k)
    .send(body);

const serviceCtx = (): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:test',
    tenantId: A,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: 'corr_aa_test',
  now: new Date(),
});

const fetchNow = (requestId: string) =>
  env.deps.txRunner.withTenantTx(serviceCtx(), (tx) => runAaFetch(env.deps, tx, serviceCtx(), requestId));

const row = async (id: string) =>
  (await q(`select * from app.aa_consent_request where id = $1`, [id])).rows[0];
const handleOf = async (id: string) => String((await row(id)).vendor_ref);
const analysesOf = async (appId: string) =>
  (await q(`select * from app.bank_statement_analysis where application_id = $1`, [appId])).rows;

function callback(payload: unknown, opts: { id?: string; secret?: string } = {}) {
  const raw = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const sig = `v1=${crypto
    .createHmac('sha256', opts.secret ?? SIGNING)
    .update(`${ts}.${raw}`)
    .digest('hex')}`;
  return request(env.anonymousApp())
    .post('/public/v1/webhooks/mock_aa/cpi_aa_1')
    .set('Content-Type', 'application/json')
    .set('X-Webhook-Id', opts.id ?? `whk_${crypto.randomUUID()}`)
    .set('X-Webhook-Timestamp', String(ts))
    .set('X-Webhook-Signature', sig)
    .send(raw);
}

/** Publishes the waiting webhook events of tenant A to the AA subscriber only, as the relay does. */
async function relay() {
  const r = new OutboxRelay({
    txRunner: env.deps.txRunner,
    subscribers: [createAaConsentWebhookSubscriber(env.deps)],
  });
  const waiting = await q(
    `select id from app.outbox_event where tenant_id = $1 and event_type = 'integration.webhook_received' and published_at is null`,
    [A],
  );
  for (const e of waiting.rows) await r.publishOne(A, e.id);
}

const decide = async (requestId: string, consentStatus: string, id?: string) => {
  const res = await callback({ consentHandle: await handleOf(requestId), consentStatus }, { id });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await relay();
  return res;
};

beforeAll(async () => {
  env = await startIsolationEnv();
  A = env.A.tenantId;
  await application(APP, 'cust_aa_1', '+919800000001');
  await application(APP_NO_MOBILE, 'cust_aa_2', null);
  await application(APP_EXP, 'cust_aa_3', '+919800000003');
  await application(APP_REJ, 'cust_aa_4', '+919800000004');
  await application(APP_FAIL, 'cust_aa_5', '+919800000005');
  await q(
    `insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status,
                                              created_by, updated_by)
     values ($1, $2, 'MOCK_AA', 'BANKING.AA_CONSENT', 'SANDBOX', $3, '{}'::jsonb, 'ACTIVE', 'iso', 'iso')`,
    [`itc_aa_${A}`, A, `vault://tenants/${A}/sandbox/mock_aa/credentials`],
  );
  await q(
    `insert into app.public_entry_index (connection_path_id, tenant_id, provider, connection_id, signing_secret)
     values ('cpi_aa_1', $1, 'mock_aa', $2, $3)`,
    [A, `itc_aa_${A}`, SIGNING],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('F-08 TEST-AA-INT Account Aggregator consent', () => {
  let requestId = '';

  it('TEST-AA-INT-01 without bank_analysis.run or .read the request and the read are 403; Idempotency-Key is required', async () => {
    const other = env.appAs(env.A, ['application.read', 'application.update']);
    expect(
      (
        await request(other)
          .post(`/v1/applications/${APP}/aa-consents`)
          .set('Idempotency-Key', key('x'))
          .send(RANGE)
      ).status,
    ).toBe(403);
    expect((await request(other).get(`/v1/applications/${APP}/aa-consents/latest`)).status).toBe(403);
    const noKey = await request(env.appAs(env.A, RUN))
      .post(`/v1/applications/${APP}/aa-consents`)
      .send(RANGE);
    expect(noKey.status).toBe(400);
  });

  it('TEST-AA-INT-02 without a live BANK_STATEMENT_AA consent it is 422 CONSENT_REQUIRED (an analysis consent is not enough) and nothing is stored', async () => {
    await consent('cns_aa_analysis', 'cust_aa_1', 'BANK_STATEMENT_ANALYSIS');
    const res = await post(APP);
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    expect(res.body.error.details[0].issue).toBe('BANK_STATEMENT_AA_REQUIRED');
    expect((await q(`select count(*)::int as n from app.aa_consent_request`)).rows[0].n).toBe(0);
    for (const [id, c] of [
      ['cns_aa_1', 'cust_aa_1'],
      ['cns_aa_2', 'cust_aa_2'],
      ['cns_aa_3', 'cust_aa_3'],
      ['cns_aa_4', 'cust_aa_4'],
      ['cns_aa_5', 'cust_aa_5'],
    ]) {
      await consent(id!, c!);
    }
  });

  it('TEST-AA-INT-03 a period that ends after today, runs backwards or is longer than 731 days is 422', async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const future = await post(APP, { rangeFrom: '2026-01-01', rangeTo: tomorrow });
    expect(future.status).toBe(422);
    expect(future.body.error.details[0].issue).toBe('IN_FUTURE');
    expect((await post(APP, { rangeFrom: '2026-10-31', rangeTo: '2026-05-01' })).status).toBe(422);
    expect((await post(APP, { rangeFrom: '2023-01-01', rangeTo: '2026-10-31' })).status).toBe(422);
    expect((await post(APP, { ...RANGE, tenantId: 'ten_other' })).status).toBe(422); // strict body
  });

  it('TEST-AA-INT-04 a customer with no mobile number cannot be sent a request (422 NO_MOBILE)', async () => {
    const res = await post(APP_NO_MOBILE);
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.details[0].issue).toBe('NO_MOBILE');
  });

  it('TEST-AA-INT-05a an application with no request yet reads as 204 with no body; an unknown application is still 404', async () => {
    const none = await request(env.appAs(env.A, BOTH)).get(
      `/v1/applications/${APP_NO_MOBILE}/aa-consents/latest`,
    );
    expect(none.status).toBe(204);
    expect(none.body).toEqual({});
    expect(
      (await request(env.appAs(env.A, BOTH)).get(`/v1/applications/app_nope/aa-consents/latest`)).status,
    ).toBe(404);
  });

  it('TEST-AA-INT-05 a retryable provider error is 503, stores nothing, and leaves the key usable', async () => {
    await setProvider({ simulateError: 'TIMEOUT' });
    const k = key('retry');
    const res = await post(APP, RANGE, k);
    expect(res.status, JSON.stringify(res.body)).toBe(503);
    expect((await q(`select count(*)::int as n from app.aa_consent_request`)).rows[0].n).toBe(0);
    await setProvider({});
    const again = await post(APP, RANGE, k);
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    requestId = again.body.id;
    const replay = await post(APP, RANGE, k);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(requestId);
    expect(replay.headers['idempotent-replayed']).toBe('true');
  });

  it('TEST-AA-INT-06 the request keeps only the handle, status and dates; audit and outbox name no handle; GET shows no handle', async () => {
    const r = await row(requestId);
    expect(r).toMatchObject({
      status: 'PENDING',
      vendor: 'MOCK_AA',
      consent_record_id: 'cns_aa_1',
      decided_at: null,
      fetched_at: null,
    });
    expect(String(r.vendor_ref)).toMatch(/^maa_/);
    const audit = (await q(`select after from app.audit_event where action = 'aa_consent.requested'`)).rows;
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(String(r.vendor_ref));
    expect(JSON.stringify(audit)).not.toContain('9800000001');
    const evt = (await q(`select payload from app.outbox_event where event_type = 'aa_consent.requested'`))
      .rows;
    expect(evt).toHaveLength(1);
    expect(JSON.stringify(evt)).not.toContain(String(r.vendor_ref));
    const got = await request(env.appAs(env.A, BOTH)).get(`/v1/applications/${APP}/aa-consents/latest`);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({
      id: requestId,
      status: 'PENDING',
      rangeFrom: RANGE.rangeFrom,
      rangeTo: RANGE.rangeTo,
    });
    expect(JSON.stringify(got.body)).not.toContain(String(r.vendor_ref));
    expect(got.headers.etag).toBe('"0"');
  });

  it('TEST-AA-INT-07 a second request while one is in progress is 409 INVALID_STATE', async () => {
    const res = await post(APP);
    expect(res.status).toBe(409);
    expect(res.body.error.details[0].issue).toBe('AA_REQUEST_IN_PROGRESS');
  });

  it('TEST-AA-INT-08 no fetch without an approved consent: a pending request is refused and the provider is not asked', async () => {
    expect(await fetchNow(requestId)).toBe('REFUSED_NOT_APPROVED');
    expect(await analysesOf(APP)).toEqual([]);
    expect((await row(requestId)).fetched_at).toBeNull();
  });

  it('TEST-AA-INT-09 a callback with a bad signature is refused and stores nothing', async () => {
    const res = await callback(
      { consentHandle: await handleOf(requestId), consentStatus: 'ACTIVE' },
      { secret: 'wrong' },
    );
    expect(res.status).toBe(401);
    expect(
      (await q(`select count(*)::int as n from app.inbound_webhook where provider = 'mock_aa'`)).rows[0].n,
    ).toBe(0);
    await relay();
    expect((await row(requestId)).status).toBe('PENDING');
  });

  it('TEST-AA-INT-10 a signed approval moves the request to APPROVED once and queues the one fetch; a repeat is a no-op', async () => {
    const first = await decide(requestId, 'ACTIVE', 'whk_aa_approve_1');
    expect(first.body.duplicate).toBe(false);
    const r = await row(requestId);
    expect(r.status).toBe('APPROVED');
    expect(r.decided_at).not.toBeNull();
    const jobs = await q(`select payload from app.job_queue where job_type = $1`, [AA_FETCH_JOB]);
    expect(jobs.rows.map((j) => j.payload.aaConsentRequestId)).toEqual([requestId]);
    // The same event id again: stored once.
    const dup = await decide(requestId, 'ACTIVE', 'whk_aa_approve_1');
    expect(dup.body.duplicate).toBe(true);
    // A new event id with the same status: nothing changes.
    await decide(requestId, 'ACTIVE');
    expect((await row(requestId)).lock_version).toBe(r.lock_version);
    expect(
      (await q(`select count(*)::int as n from app.audit_event where action = 'aa_consent.approved'`)).rows[0]
        .n,
    ).toBe(1);
  });

  it('TEST-AA-INT-11 the fetch runs once on the approved consent and hands the data to the P4-15 analysis', async () => {
    expect(await fetchNow(requestId)).toBe('SUBMITTED');
    expect(await fetchNow(requestId)).toBe('ALREADY_FETCHED');
    const [a] = await analysesOf(APP);
    expect(a).toMatchObject({
      status: 'SUBMITTED',
      vendor: 'MOCK_AA',
      aa_consent_request_id: requestId,
      consent_record_id: 'cns_aa_1',
      document_version_ids: [],
    });
    expect((await row(requestId)).fetched_at).not.toBeNull();
    const poll = await q(
      `select payload from app.job_queue where job_type = 'BANK_ANALYSIS_POLL' and payload->>'analysisId' = $1`,
      [a.id],
    );
    expect(poll.rows).toHaveLength(1);
    await env.deps.txRunner.withTenantTx(serviceCtx(), (tx) =>
      createBankAnalysisPollHandler(env.deps)(tx, A, { analysisId: a.id, round: 1 }),
    );
    const got = await request(env.appAs(env.A, BOTH)).get(`/v1/applications/${APP}/bank-analyses/latest`);
    expect(got.status).toBe(200);
    expect(got.body.status).toBe('COMPLETED');
    expect(got.body.documentVersionIds).toEqual([]);
    expect(got.body.summary.accountLast4).toBe('4567');
    // A late revocation of a consent whose data was already used changes nothing.
    await decide(requestId, 'REVOKED');
    expect((await row(requestId)).status).toBe('APPROVED');
    // The application is free for a new request now.
    expect((await post(APP)).status).toBe(201);
  });

  it('TEST-AA-INT-12 an expired consent refuses the fetch; an approval after the time is up is recorded as EXPIRED', async () => {
    const one = await post(APP_EXP);
    expect(one.status).toBe(201);
    await decide(one.body.id, 'ACTIVE');
    await q(`update app.aa_consent_request set expires_at = now() - interval '1 minute' where id = $1`, [
      one.body.id,
    ]);
    expect(await fetchNow(one.body.id)).toBe('REFUSED_EXPIRED');
    expect((await row(one.body.id)).status).toBe('EXPIRED');
    expect(await analysesOf(APP_EXP)).toEqual([]);

    const two = await post(APP_EXP);
    expect(two.status, JSON.stringify(two.body)).toBe(201);
    await q(`update app.aa_consent_request set expires_at = now() - interval '1 minute' where id = $1`, [
      two.body.id,
    ]);
    const read = await request(env.appAs(env.A, BOTH)).get(`/v1/applications/${APP_EXP}/aa-consents/latest`);
    expect(read.body.status).toBe('EXPIRED'); // a pending request whose time is up reads as EXPIRED
    await decide(two.body.id, 'ACTIVE');
    expect((await row(two.body.id)).status).toBe('EXPIRED');
    expect(await fetchNow(two.body.id)).toBe('REFUSED_NOT_APPROVED');
  });

  it('TEST-AA-INT-13 a rejection is final: a later approval changes nothing, and a new request may be sent', async () => {
    const one = await post(APP_REJ);
    await decide(one.body.id, 'REJECTED');
    expect((await row(one.body.id)).status).toBe('REJECTED');
    await decide(one.body.id, 'ACTIVE');
    expect((await row(one.body.id)).status).toBe('REJECTED');
    expect(await fetchNow(one.body.id)).toBe('REFUSED_NOT_APPROVED');
    expect((await post(APP_REJ)).status).toBe(201);
  });

  it('TEST-AA-INT-14 an unrecognised callback changes nothing and is audited', async () => {
    const pending = (
      await q(`select id from app.aa_consent_request where application_id = $1 and status = 'PENDING'`, [
        APP_REJ,
      ])
    ).rows[0];
    await decide(pending.id, 'PAUSED');
    await callback({ something: 'else' });
    await relay();
    expect((await row(pending.id)).status).toBe('PENDING');
    expect(
      (await q(`select count(*)::int as n from app.audit_event where action = 'aa_consent.webhook_rejected'`))
        .rows[0].n,
    ).toBe(2);
  });

  it('TEST-AA-INT-15 a permanent provider error on the fetch is a FAILED analysis in words; a retryable one is thrown for the job to retry', async () => {
    const one = await post(APP_FAIL);
    await decide(one.body.id, 'ACTIVE');
    await setProvider({ simulateError: 'TIMEOUT' });
    await expect(fetchNow(one.body.id)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(await analysesOf(APP_FAIL)).toEqual([]);
    await setProvider({ simulateError: 'BAD_REQUEST' });
    expect(await fetchNow(one.body.id)).toBe('FAILED');
    await setProvider({});
    const [a] = await analysesOf(APP_FAIL);
    expect(a).toMatchObject({
      status: 'FAILED',
      failure_code: 'AA_FETCH_FAILED',
      aa_consent_request_id: one.body.id,
    });
  });
});
