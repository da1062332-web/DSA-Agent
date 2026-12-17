// F-05 lender status from email against a real database (migration 0178; TEST-LEM). A lender's email posted by the tenant's email provider is
// verified, read against the lender's rule, kept as parsed fields and a masked excerpt only, and, when it is a confident match on an automatic
// rule, moves the case with status source EMAIL_PARSED. Anything else waits in the review queue. Synthetic data only.
import crypto from 'node:crypto';
import type { DomainEventEnvelope, PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLenderEmailSubscriber } from '../src/modules/integrations/lender-email/inbound';
import { lenderEmailContext } from '../src/modules/integrations/lender-email/store';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

let env: IsolationEnv;
const DEPLOYMENT_SECRET = 'lender-email-int-deployment-secret-0123456789';
const SETUP: PermissionCode[] = ['integration.manage', 'integration.read'];
const OPS: PermissionCode[] = ['lender_case.update_status', 'lender_case.read'];
const S = { lender: '', other: '', version: '', emp: '', cust: '', path: '', secret: '', ruleVersion: 0 };
let seq = 0;
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

async function seedCase(reference: string | null, status = 'SUBMITTED'): Promise<string> {
  const t = env.A;
  const u = t.userIds[0];
  seq += 1;
  const appId = `app_lemint_${seq}`;
  const caseId = `lcs_lemint_${seq}`;
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id, requested_amount, tenure_months,
                                      applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', $5, 500000.00, 36, 'SALARIED', 'SUBMITTED', $6, $6, $6)`,
    [appId, t.tenantId, t.branchId, S.cust, S.version, u],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status, lender_reference,
                                 submission_channel, submitted_at, status_source, last_status_at, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, 1, $7, $8, 'EMAIL', now(), 'MANUAL', now(), $9, $9)`,
    [caseId, t.tenantId, appId, S.lender, S.version, S.emp, status, reference, u],
  );
  return caseId;
}

/** What the provider's mail server reports for an email lender X really sent: DKIM passed for its domain. */
const DKIM_PASS = { spf: 'pass', dkim: [{ domain: 'lenderx.example.com', result: 'pass' }], dmarc: 'pass' };

const sign = (secret: string, ts: string, raw: string) =>
  `v1=${crypto.createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex')}`;

async function post(
  body: Record<string, unknown>,
  over: { path?: string; secret?: string; ts?: string } = {},
) {
  const raw = JSON.stringify(body);
  const ts = over.ts ?? String(Math.floor(Date.now() / 1000));
  return request(env.anonymousApp())
    .post(`/public/v1/lender-email/inbound/${over.path ?? S.path}`)
    .set('Content-Type', 'application/json')
    .set('X-Email-Timestamp', ts)
    .set('X-Email-Signature', sign(over.secret ?? S.secret, ts, raw))
    .send(raw);
}

const emailRow = async (messageId: string) =>
  (await q(`select * from app.inbound_lender_email where message_id = $1`, [messageId])).rows[0];
const caseRow = async (id: string) =>
  (await q(`select status, status_source, lock_version from app.lender_case where id = $1`, [id])).rows[0];

/** What the outbox relay does: hand the integration.webhook_received event of this email to the subscriber. */
async function deliver(emailId: string) {
  const ev = (
    await q(
      `select id, payload from app.outbox_event where event_type = 'integration.webhook_received' and payload->>'inboundLenderEmailId' = $1`,
      [emailId],
    )
  ).rows[0];
  const envelope = {
    id: ev.id,
    type: 'integration.webhook_received',
    data: ev.payload,
  } as unknown as DomainEventEnvelope;
  await createLenderEmailSubscriber(env.deps)(lenderEmailContext(env.A.tenantId, 'corr_lem_relay'), envelope);
}

beforeAll(async () => {
  env = await startIsolationEnv();
  // The deployment secret the inbox secret is sealed with. The harness deps are shared by every app it builds, so setting it here reaches them.
  env.deps.documentLinkSecret = DEPLOYMENT_SECRET;
  const a = env.A;
  const u = a.userIds[0];
  S.lender = 'lnd_lemint_x';
  S.other = 'lnd_lemint_y';
  S.version = 'prv_lemint_1';
  S.emp = 'emp_lemint_1';
  S.cust = 'cust_lemint_1';
  for (const [id, name] of [
    [S.lender, 'Lender X Synthetic'],
    [S.other, 'Lender Y Synthetic'],
  ]) {
    await q(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, $3, 'NBFC', $4, $4)`,
      [id, a.tenantId, name, u],
    );
  }
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
     values ('prd_lemint_1', $1, $2, 'Email PL', 'PL', '{SALARIED}', false, $3, $3)`,
    [a.tenantId, S.lender, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency, tenure_min_months,
                                          tenure_max_months, created_by)
     values ($1, $2, 'prd_lemint_1', 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, $3)`,
    [S.version, a.tenantId, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status, created_by, updated_by)
     values ($1, $2, $3, $4, 'DSA-LEM', daterange(current_date - 30, current_date + 365), '{PL}', 'ACTIVE', $5, $5)`,
    [S.emp, a.tenantId, a.orgId, S.lender, u],
  );
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Email Customer', $3, $4, $4)`,
    [S.cust, a.tenantId, a.branchId, u],
  );

  // The owner sets up the inbound address and lender X's rule through the API.
  const setup = env.appAs(a, SETUP);
  const issued = await request(setup).post('/v1/lender-email/inbox/secret').send({});
  expect(issued.status, JSON.stringify(issued.body)).toBe(200);
  S.secret = issued.body.signingSecret;
  S.path = String(issued.body.inboundPath).split('/').pop()!;
  const rule = await request(setup)
    .put(`/v1/lenders/${S.lender}/email-rule`)
    .send({
      senderDomain: 'lenderx.example.com',
      referencePattern: '\\b(LX-\\d{3,8})\\b',
      statusWords: {
        sanctioned: 'SANCTIONED',
        'query raised': 'QUERY_RAISED',
        'logged in': 'UNDER_PROCESSING',
        declined: 'REJECTED',
      },
      automatic: true,
      active: true,
    });
  expect(rule.status, JSON.stringify(rule.body)).toBe(201);
  S.ruleVersion = rule.body.version;
}, 300_000);

afterAll(async () => {
  await env?.stop();
});

describe('TEST-LEM inbound lender email', () => {
  it('TEST-LEM-101 the inbox secret is shown once, kept only sealed, and the inbox read shows only its hint', async () => {
    const stored = (await q(`select * from app.lender_email_inbox where tenant_id = $1`, [env.A.tenantId]))
      .rows[0];
    expect(JSON.stringify(stored)).not.toContain(S.secret);
    expect(stored.secret_hint).toBe(S.secret.slice(-4));
    const read = await request(env.appAs(env.A, ['integration.read'])).get('/v1/lender-email/inbox');
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ configured: true, active: true, secretHint: S.secret.slice(-4) });
    expect(JSON.stringify(read.body)).not.toContain(S.secret);
    // Not in the idempotency store either.
    const idem = await q(
      `select count(*)::int as n from app.idempotency_key where response_body::text like $1`,
      [`%${S.secret}%`],
    );
    expect(idem.rows[0].n).toBe(0);
  });

  it('TEST-LEM-102 the workflow: "Application LX-991 logged in" from lender X, DKIM-verified, moves case LX-991 to UNDER_PROCESSING with source EMAIL_PARSED', async () => {
    const caseId = await seedCase('LX-991');
    const res = await post({
      messageId: '<m-991@lenderx.example.com>',
      from: 'Credit Ops <credit@lenderx.example.com>',
      subject: 'Application LX-991 logged in',
      text: 'Dear partner, the application LX-991 has been logged in.',
      authentication: DKIM_PASS,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ received: true, duplicate: false });

    const pending = await emailRow('<m-991@lenderx.example.com>');
    expect(pending).toMatchObject({
      state: 'PENDING',
      lender_id: S.lender,
      parsed_reference: 'LX-991',
      parsed_status: 'UNDER_PROCESSING',
      matched_case_id: caseId,
      sender_verified: true,
      automatic: true,
      sender_domain: 'lenderx.example.com',
    });
    await deliver(pending.id);

    expect(await caseRow(caseId)).toMatchObject({
      status: 'UNDER_PROCESSING',
      status_source: 'EMAIL_PARSED',
    });
    expect(await emailRow('<m-991@lenderx.example.com>')).toMatchObject({
      state: 'APPLIED',
      outcome: 'APPLIED_AUTOMATICALLY',
      applied_status: 'UNDER_PROCESSING',
    });
    const history = await q(
      `select to_status, status_source from app.lender_case_status_history where lender_case_id = $1 order by occurred_at desc limit 1`,
      [caseId],
    );
    expect(history.rows[0]).toEqual({ to_status: 'UNDER_PROCESSING', status_source: 'EMAIL_PARSED' });

    // A second delivery of the same event (at-least-once relay) changes nothing.
    const before = await caseRow(caseId);
    await deliver(pending.id);
    expect((await caseRow(caseId)).lock_version).toBe(before.lock_version);
  });

  it('TEST-LEM-112 API-LEM-011: a reviewer sees whether emails can arrive and when the last one did, never the address or the secret', async () => {
    const res = await request(env.appAs(env.A, ['lender_case.update_status'])).get('/v1/lender-email/status');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const last = await q(`select max(received_at) as at from app.inbound_lender_email where tenant_id = $1`, [
      env.A.tenantId,
    ]);
    expect(res.body).toEqual({
      configured: true,
      active: true,
      lastReceivedAt: new Date(last.rows[0].at).toISOString(),
    });
    expect(JSON.stringify(res.body)).not.toContain(S.path);
    const refused = await request(env.appAs(env.A, ['lender.read'])).get('/v1/lender-email/status');
    expect(refused.status).toBe(403);
  });

  it('TEST-LEM-103 the same message twice changes nothing', async () => {
    const caseId = await seedCase('LX-1001');
    const body = {
      messageId: '<m-dup@lenderx.example.com>',
      from: 'credit@lenderx.example.com',
      subject: 'LX-1001 logged in',
      text: '',
      authentication: DKIM_PASS,
    };
    expect((await post(body)).body).toEqual({ received: true, duplicate: false });
    const first = await emailRow(body.messageId);
    await deliver(first.id);
    const moved = await caseRow(caseId);
    expect(moved.status).toBe('UNDER_PROCESSING');

    const again = await post(body);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ received: true, duplicate: true });
    const rows = await q(`select count(*)::int as n from app.inbound_lender_email where message_id = $1`, [
      body.messageId,
    ]);
    expect(rows.rows[0].n).toBe(1);
    expect((await caseRow(caseId)).lock_version).toBe(moved.lock_version);
  });

  it('TEST-LEM-104 the signature is checked: a wrong secret, a stale timestamp, a changed body or an unknown path all answer the same 401', async () => {
    const body = {
      messageId: '<m-bad@x>',
      from: 'credit@lenderx.example.com',
      subject: 'LX-1 sanctioned',
      text: '',
    };
    const wrong = await post(body, { secret: 'lem_not_the_secret' });
    expect(wrong.status).toBe(401);
    const stale = await post(body, { ts: String(Math.floor(Date.now() / 1000) - 3600) });
    expect(stale.status).toBe(401);
    const unknown = await post(body, { path: `le_${'z'.repeat(40)}` });
    expect(unknown.status).toBe(401);
    const ts = String(Math.floor(Date.now() / 1000));
    const tampered = await request(env.anonymousApp())
      .post(`/public/v1/lender-email/inbound/${S.path}`)
      .set('Content-Type', 'application/json')
      .set('X-Email-Timestamp', ts)
      .set('X-Email-Signature', sign(S.secret, ts, JSON.stringify(body)))
      .send(JSON.stringify({ ...body, subject: 'LX-1 declined' }));
    expect(tampered.status).toBe(401);
    for (const r of [wrong, stale, unknown, tampered]) expect(r.body.error.code).toBe('UNAUTHENTICATED');
    expect(await emailRow('<m-bad@x>')).toBeUndefined();
  });

  it('TEST-LEM-105 an illegal transition goes to the queue, not applied', async () => {
    const caseId = await seedCase('LX-2002', 'SANCTIONED');
    await post({
      messageId: '<m-illegal@x>',
      from: 'credit@lenderx.example.com',
      subject: 'LX-2002 logged in',
      text: '',
      authentication: DKIM_PASS,
    });
    const row = await emailRow('<m-illegal@x>');
    await deliver(row.id);
    expect(await caseRow(caseId)).toMatchObject({ status: 'SANCTIONED', status_source: 'MANUAL' });
    expect(await emailRow('<m-illegal@x>')).toMatchObject({
      state: 'PENDING',
      outcome: 'TRANSITION_REFUSED',
      automatic: false,
    });
  });

  it('TEST-LEM-110 a forged sender never moves a case: no DKIM result, a DKIM failure, or a pass for another domain all wait as SENDER_NOT_VERIFIED', async () => {
    const caseId = await seedCase('LX-5005');
    const forgeries: [string, Record<string, unknown> | undefined][] = [
      ['<m-forged-1@x>', undefined],
      [
        '<m-forged-2@x>',
        { dkim: [{ domain: 'lenderx.example.com', result: 'fail' }], spf: 'pass', dmarc: 'pass' },
      ],
      ['<m-forged-3@x>', { dkim: [{ domain: 'attacker.example.net', result: 'pass' }] }],
      // A pass for a parent of the lender's domain is outside the rule: the lender's rule names lenderx.example.com.
      ['<m-forged-4@x>', { dkim: [{ domain: 'example.com', result: 'pass' }] }],
    ];
    for (const [messageId, authentication] of forgeries) {
      const res = await post({
        messageId,
        from: 'credit@lenderx.example.com',
        subject: 'LX-5005 logged in',
        text: '',
        ...(authentication ? { authentication } : {}),
      });
      expect(res.status).toBe(200);
      const row = await emailRow(messageId);
      expect(row, messageId).toMatchObject({
        state: 'PENDING',
        outcome: 'SENDER_NOT_VERIFIED',
        matched_case_id: caseId,
        sender_verified: false,
        automatic: false,
      });
      await deliver(row.id);
    }
    expect(await caseRow(caseId)).toMatchObject({ status: 'SUBMITTED', status_source: 'MANUAL' });

    // The queue says so, for the person reviewing it.
    const list = await request(env.appAs(env.A, OPS)).get('/v1/lender-emails?state=PENDING');
    const item = list.body.data.find((e: { messageId: string }) => e.messageId === '<m-forged-1@x>');
    expect(item).toMatchObject({ outcome: 'SENDER_NOT_VERIFIED', senderVerified: false });
  });

  it('TEST-LEM-111 a sanction or a rejection is never applied automatically, even from a verified sender; the reviewer gives the decline reason', async () => {
    const sanctionCase = await seedCase('LX-6006');
    const rejectCase = await seedCase('LX-6007');
    await post({
      messageId: '<m-sanction@x>',
      from: 'credit@lenderx.example.com',
      subject: 'Application LX-6006 sanctioned',
      text: '',
      authentication: DKIM_PASS,
    });
    await post({
      messageId: '<m-reject@x>',
      from: 'credit@lenderx.example.com',
      subject: 'Application LX-6007 declined',
      text: '',
      authentication: DKIM_PASS,
    });
    for (const [messageId, caseId, status] of [
      ['<m-sanction@x>', sanctionCase, 'SANCTIONED'],
      ['<m-reject@x>', rejectCase, 'REJECTED'],
    ] as const) {
      const row = await emailRow(messageId);
      expect(row).toMatchObject({
        outcome: 'STATUS_NEEDS_REVIEW',
        parsed_status: status,
        sender_verified: true,
        automatic: false,
      });
      await deliver(row.id);
      expect((await caseRow(caseId)).status).toBe('SUBMITTED');
    }

    const row = await emailRow('<m-reject@x>');
    const accepted = await request(env.appAs(env.A, OPS))
      .post(`/v1/lender-emails/${row.id}/accept`)
      .set('If-Match', `"${row.lock_version}"`)
      .send({ declineReasonCode: 'CREDIT_HISTORY' });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const c = (await q(`select status, decline_reason_code from app.lender_case where id = $1`, [rejectCase]))
      .rows[0];
    expect(c).toEqual({ status: 'REJECTED', decline_reason_code: 'CREDIT_HISTORY' });

    const bad = await request(env.appAs(env.A, OPS))
      .post(`/v1/lender-emails/${(await emailRow('<m-sanction@x>')).id}/accept`)
      .set('If-Match', '"0"')
      .send({ declineReasonCode: 'NOT_A_REASON' });
    expect(bad.status).toBe(422);
  });

  it('TEST-LEM-106 an email with no reference waits for ops, who accept it onto the right case; another is rejected', async () => {
    const caseId = await seedCase('LX-3003');
    await post({
      messageId: '<m-noref@x>',
      from: 'credit@lenderx.example.com',
      subject: 'Your file has a query raised',
      text: '',
    });
    const row = await emailRow('<m-noref@x>');
    expect(row).toMatchObject({
      state: 'PENDING',
      outcome: 'NO_REFERENCE',
      parsed_status: 'QUERY_RAISED',
      automatic: false,
    });
    await deliver(row.id);
    expect((await emailRow('<m-noref@x>')).state).toBe('PENDING');

    const ops = env.appAs(env.A, OPS);
    const list = await request(ops).get('/v1/lender-emails?state=PENDING');
    expect(list.status).toBe(200);
    const item = list.body.data.find((e: { id: string }) => e.id === row.id);
    expect(item).toMatchObject({
      outcome: 'NO_REFERENCE',
      lenderName: 'Lender X Synthetic',
      matchedCaseId: null,
    });

    const noCase = await request(ops)
      .post(`/v1/lender-emails/${row.id}/accept`)
      .set('If-Match', `"${item.version}"`)
      .send({});
    expect(noCase.status).toBe(422);
    const accepted = await request(ops)
      .post(`/v1/lender-emails/${row.id}/accept`)
      .set('If-Match', `"${item.version}"`)
      .send({ caseId });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body).toMatchObject({
      state: 'APPLIED',
      outcome: 'APPLIED_BY_REVIEW',
      appliedStatus: 'QUERY_RAISED',
    });
    expect(await caseRow(caseId)).toMatchObject({ status: 'QUERY_RAISED', status_source: 'EMAIL_PARSED' });
    // The question itself is saved, with a task, so it can be answered: a bare status move left nothing to respond to.
    const asked = (await q(`select * from app.lender_query where lender_case_id = $1`, [caseId])).rows;
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ text: row.excerpt_masked, responded_at: null });
    expect(asked[0].task_id).not.toBeNull();
    await q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
       values ('cnst_lemint_share', $1, 'CUSTOMER', $2, 'SHARE_WITH_LENDER', $3, 'V1.0', 'IN_PERSON', $4, now())`,
      [env.A.tenantId, S.cust, S.lender, env.A.userIds[0]],
    );
    const answered = await request(ops)
      .post(`/v1/lender-queries/${asked[0].id}/responses`)
      .send({ text: 'Synthetic answer sent', documentReferences: [] });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect((await caseRow(caseId)).status).toBe('QUERY_RESPONDED');
    const again = await request(ops)
      .post(`/v1/lender-emails/${row.id}/accept`)
      .set('If-Match', `"${accepted.body.version}"`)
      .send({ caseId });
    expect(again.status).toBe(409);

    await post({
      messageId: '<m-junk@x>',
      from: 'news@unknown.example.org',
      subject: 'Festive offers',
      text: 'hello',
    });
    const junk = await emailRow('<m-junk@x>');
    expect(junk).toMatchObject({ outcome: 'NO_RULE', lender_id: null });
    const rejected = await request(ops)
      .post(`/v1/lender-emails/${junk.id}/reject`)
      .set('If-Match', `"${junk.lock_version}"`)
      .send({});
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ state: 'REJECTED', outcome: 'REJECTED_BY_REVIEW' });
  });

  it('TEST-LEM-113 a query applied automatically is saved as a question; on a case that cannot take one it waits in the queue', async () => {
    const send = async (messageId: string, reference: string) => {
      await post({
        messageId,
        from: 'credit@lenderx.example.com',
        subject: `Application ${reference} query raised`,
        text: 'Please send the latest salary slip.',
        authentication: DKIM_PASS,
      });
      const stored = await emailRow(messageId);
      await deliver(stored.id);
      return emailRow(messageId);
    };

    const open = await seedCase('LX-7001');
    expect(await send('<m-7001@x>', 'LX-7001')).toMatchObject({
      state: 'APPLIED',
      outcome: 'APPLIED_AUTOMATICALLY',
    });
    const asked = (await q(`select text from app.lender_query where lender_case_id = $1`, [open])).rows;
    expect(asked).toHaveLength(1);
    expect(asked[0].text).toContain('latest salary slip');
    expect(await caseRow(open)).toMatchObject({ status: 'QUERY_RAISED', status_source: 'EMAIL_PARSED' });

    const approved = await seedCase('LX-7002', 'SANCTIONED');
    expect(await send('<m-7002@x>', 'LX-7002')).toMatchObject({
      state: 'PENDING',
      outcome: 'TRANSITION_REFUSED',
    });
    const none = await q(`select count(*)::int as n from app.lender_query where lender_case_id = $1`, [
      approved,
    ]);
    expect(none.rows[0].n).toBe(0);
  });

  it('TEST-LEM-114 accepting an email onto a case with no reference keeps the number, so the next email finds the case; a number is never moved or overwritten', async () => {
    const ops = env.appAs(env.A, OPS);
    const refOf = async (id: string) =>
      (await q(`select lender_reference from app.lender_case where id = $1`, [id])).rows[0].lender_reference;
    const arrive = async (messageId: string, subject: string) => {
      await post({ messageId, from: 'credit@lenderx.example.com', subject, text: '' });
      return emailRow(messageId);
    };
    const accept = (row: { id: string; lock_version: number }, caseId: string) =>
      request(ops)
        .post(`/v1/lender-emails/${row.id}/accept`)
        .set('If-Match', `"${row.lock_version}"`)
        .send({ caseId });

    const caseId = await seedCase(null);
    const first = await arrive('<m-8001a@x>', 'LX-8001 logged in');
    expect(first).toMatchObject({ outcome: 'NO_CASE', matched_case_id: null });
    expect((await accept(first, caseId)).status).toBe(200);
    expect(await refOf(caseId)).toBe('LX-8001');
    expect(await arrive('<m-8001b@x>', 'LX-8001 query raised')).toMatchObject({ matched_case_id: caseId });

    // The same for a query, which takes its own path.
    const queried = await seedCase(null);
    expect((await accept(await arrive('<m-8002@x>', 'LX-8002 query raised'), queried)).status).toBe(200);
    expect(await refOf(queried)).toBe('LX-8002');

    // A case that has a number keeps it; a number another case already has is not given to a second one.
    const numbered = await seedCase('LX-8003');
    expect((await accept(await arrive('<m-8004@x>', 'LX-8004 logged in'), numbered)).status).toBe(200);
    expect(await refOf(numbered)).toBe('LX-8003');
    const other = await seedCase(null);
    expect((await accept(await arrive('<m-8003@x>', 'LX-8003 logged in'), other)).status).toBe(200);
    expect(await refOf(other)).toBeNull();
  });

  it('TEST-LEM-107 a rule that is not automatic sends even a confident match to the queue', async () => {
    const caseId = await seedCase('LX-4004');
    const setup = env.appAs(env.A, SETUP);
    const current = await request(setup).get(`/v1/lenders/${S.lender}/email-rule`);
    const manual = await request(setup)
      .put(`/v1/lenders/${S.lender}/email-rule`)
      .set('If-Match', String(current.headers.etag))
      .send({
        senderDomain: 'lenderx.example.com',
        referencePattern: '\\b(LX-\\d{3,8})\\b',
        statusWords: { sanctioned: 'SANCTIONED', declined: 'REJECTED' },
        automatic: false,
        active: true,
      });
    expect(manual.status).toBe(200);
    await post({
      messageId: '<m-manual@x>',
      from: 'credit@lenderx.example.com',
      subject: 'LX-4004 declined',
      text: '',
    });
    const row = await emailRow('<m-manual@x>');
    expect(row).toMatchObject({
      outcome: 'NOT_AUTOMATIC',
      matched_case_id: caseId,
      parsed_status: 'REJECTED',
      automatic: false,
    });
    await deliver(row.id);
    expect((await caseRow(caseId)).status).toBe('SUBMITTED');

    // Accepting a REJECTED from email records the decline reason OTHER (an email names no reason code of ours).
    const accepted = await request(env.appAs(env.A, OPS))
      .post(`/v1/lender-emails/${row.id}/accept`)
      .set('If-Match', `"${row.lock_version}"`)
      .send({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const c = (await q(`select status, decline_reason_code from app.lender_case where id = $1`, [caseId]))
      .rows[0];
    expect(c).toEqual({ status: 'REJECTED', decline_reason_code: 'OTHER' });
  });

  it('TEST-LEM-108 no unmasked PAN, Aadhaar, mobile or e-mail address is stored anywhere for an email, and nothing of the body past the excerpt', async () => {
    await post({
      messageId: '<m-pii@x>',
      from: 'Ravi Kumar <ravi.kumar@lenderx.example.com>',
      subject: 'LX-5005 sanctioned for ABCDE1234F',
      // The excerpt is the first 300 characters: what follows (the marker) must never be stored.
      text: `Applicant PAN abcde1234f, Aadhaar 2345 6789 0123, mobile 9876543210 / +91 98765 43210, mail ravi.k@example.com. ${'Regards. '.repeat(50)}SECRET-BODY-MARKER`,
    });
    const row = await emailRow('<m-pii@x>');
    const hook = (await q(`select payload from app.inbound_webhook where id = $1`, [row.inbound_webhook_id]))
      .rows[0];
    const audit = (
      await q(`select coalesce(json_agg(a), '[]')::text as t from app.audit_event a where entity_id = $1`, [
        row.id,
      ])
    ).rows[0];
    const stored = JSON.stringify([row, hook, audit]);
    for (const raw of [
      'ABCDE1234F',
      'abcde1234f',
      '2345 6789 0123',
      '9876543210',
      '98765 43210',
      'ravi.k@example.com',
      'ravi.kumar@lenderx.example.com',
      'Ravi Kumar',
      'SECRET-BODY-MARKER',
    ]) {
      expect(stored).not.toContain(raw);
    }
  });

  it("TEST-LEM-109 tenant isolation: tenant B cannot read, accept or reject tenant A's emails, nor read A's rule, and A's path never serves B", async () => {
    const row = await emailRow('<m-junk@x>');
    const pending = (
      await q(`select id, lock_version from app.inbound_lender_email where state = 'PENDING' limit 1`)
    ).rows[0];
    const b = env.appAs(env.B, [...OPS, ...SETUP]);
    expect((await request(b).get(`/v1/lender-emails/${row.id}`)).status).toBe(404);
    const list = await request(b).get('/v1/lender-emails');
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([]);
    if (pending) {
      const acc = await request(b)
        .post(`/v1/lender-emails/${pending.id}/accept`)
        .set('If-Match', `"${pending.lock_version}"`)
        .send({});
      expect(acc.status).toBe(404);
      const rej = await request(b)
        .post(`/v1/lender-emails/${pending.id}/reject`)
        .set('If-Match', `"${pending.lock_version}"`)
        .send({});
      expect(rej.status).toBe(404);
      expect(
        (await q(`select state from app.inbound_lender_email where id = $1`, [pending.id])).rows[0].state,
      ).toBe('PENDING');
    }
    expect((await request(b).get(`/v1/lenders/${S.lender}/email-rule`)).status).toBe(404);
    const bInbox = await request(b).get('/v1/lender-email/inbox');
    expect(bInbox.body).toMatchObject({ configured: false });
    const stored = await q(`select count(*)::int as n from app.inbound_lender_email where tenant_id = $1`, [
      env.B.tenantId,
    ]);
    expect(stored.rows[0].n).toBe(0);
  });

  it('TEST-LEM-115 a simulated email is read by the same rules, is marked simulated, and never applies itself even on an automatic rule', async () => {
    const caseId = await seedCase('LX-7001');
    const setup = env.appAs(env.A, SETUP);
    const current = await request(setup).get(`/v1/lenders/${S.lender}/email-rule`);
    const auto = await request(setup)
      .put(`/v1/lenders/${S.lender}/email-rule`)
      .set('If-Match', String(current.headers.etag))
      .send({
        senderDomain: 'lenderx.example.com',
        referencePattern: '\\b(LX-\\d{3,8})\\b',
        statusWords: { 'logged in': 'UNDER_PROCESSING' },
        automatic: true,
        active: true,
      });
    expect(auto.status).toBe(200);

    const sent = await request(setup).post('/v1/lender-email/simulate').send({
      from: 'credit@lenderx.example.com',
      subject: 'LX-7001 logged in',
      text: 'Your file has been received.',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    // The same rules read it: the lender, the reference and the status all come out, and the case is found.
    expect(sent.body).toMatchObject({
      parsedReference: 'LX-7001',
      parsedStatus: 'UNDER_PROCESSING',
      matchedCaseId: caseId,
      simulated: true,
      senderVerified: false,
      state: 'PENDING',
    });

    const row = (await q(`select * from app.inbound_lender_email where id = $1`, [sent.body.id])).rows[0];
    // The rule is automatic and UNDER_PROCESSING may be applied without a person, yet this one may not: it carries no authentication.
    expect(row).toMatchObject({
      simulated: true,
      sender_verified: false,
      automatic: false,
      outcome: 'SENDER_NOT_VERIFIED',
    });
    await deliver(row.id);
    expect((await caseRow(caseId)).status).toBe('SUBMITTED');
  });

  it('TEST-LEM-116 only integration.manage may simulate an email', async () => {
    const refused = await request(env.appAs(env.A, OPS)).post('/v1/lender-email/simulate').send({
      from: 'credit@lenderx.example.com',
      subject: 'LX-7002 logged in',
      text: '',
    });
    expect(refused.status).toBe(403);
  });

  it('TEST-LEM-117 a simulated email is masked exactly as a delivered one', async () => {
    const sent = await request(env.appAs(env.A, SETUP)).post('/v1/lender-email/simulate').send({
      from: 'credit@lenderx.example.com',
      subject: 'LX-7003 update',
      text: 'PAN ABCDE1234F, mobile 98765 43210, please check.',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const excerpt = String(sent.body.excerpt);
    expect(excerpt).not.toContain('ABCDE1234F');
    expect(excerpt).not.toContain('98765 43210');
  });
});
