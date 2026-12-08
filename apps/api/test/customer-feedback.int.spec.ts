// Customer feedback through the API against a real database (task F-07; TEST-FBK). A fully disbursed application books one feedback request
// for a tenant that switched feedback on; the job sends the signed link on the first channel that can take it; the customer answers once; a
// low score with a comment goes to the review list; the report counts by branch, RM, lender and month within the caller's reach. The send
// itself is a fake here: consent, template and provider rules belong to the messaging send-guard and are tested there. Synthetic data only.
import type { DomainEventEnvelope, MessageChannel, PermissionCode, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import type { AutomatedSendRequest, AutomatedSendResult } from '../src/modules/crm/messaging/automated-send';
import { createFeedbackSubscriber } from '../src/modules/crm/feedback/jobs';
import { feedbackTokenHash } from '../src/modules/crm/feedback/link';
import { runFeedbackJob, systemCtx } from '../src/modules/crm/feedback/service';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const BASE = 'https://crm.synthetic.example';
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
const deps = () => createProductionDeps(createTxRunner(env.db));

const as = (
  id: string,
  codes: PermissionCode[],
  scope: { scope: 'TENANT' | 'BRANCH' | 'OWN'; branchIds?: string[] } = { scope: 'TENANT' },
) =>
  createApp({
    deps: deps(),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: codes.map((code) => ({ code, scope: scope.scope, branchIds: scope.branchIds ?? [] })),
      }),
    ),
  });
const owner = () => as(env.A.userIds[0], ['config.manage', 'report.read', 'complaint.create']);

let n = 0;
async function disbursedApplication(): Promise<string> {
  n += 1;
  const appId = `app_fbk_int_${n}`;
  const t = env.A;
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Borrower', $3, $4, $4)`,
    [`cust_fbk_int_${n}`, t.tenantId, t.branchId, t.userIds[0]],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                       sales_owner_id, product_version_id, status, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', 300000.00, 'SALARIED', $5, 'prv_fbk_int', 'DISBURSED', $5, $5)`,
    [appId, t.tenantId, t.branchId, `cust_fbk_int_${n}`, t.userIds[1]],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status,
                                  submitted_at, submission_channel, last_status_at, created_by, updated_by)
     values ($1, $2, $3, 'lnd_fbk_int', 'prv_fbk_int', 'emp_fbk_int', 1, 'DISBURSED', now(), 'PORTAL', now(), 'iso', 'iso')`,
    [`lc_fbk_int_${n}`, t.tenantId, appId],
  );
  return appId;
}

const event = (appId: string, to = 'DISBURSED', from = 'PARTIALLY_DISBURSED'): DomainEventEnvelope =>
  ({
    id: `evt_fbk_${appId}_${to}`,
    type: 'application.state_changed',
    subject: { type: 'LOAN_APPLICATION', id: appId },
    data: { applicationId: appId, from, to },
  }) as unknown as DomainEventEnvelope;

const DAY = 24 * 3600_000;
// A day ago, so the links signed in the tests are still open whenever the suite runs.
const DISBURSED_AT = new Date(Math.floor(Date.now() / 1000) * 1000 - DAY);
const at = (days: number) => new Date(DISBURSED_AT.getTime() + days * DAY).toISOString();
const ctxAt = (now: Date): RequestContext => systemCtx(env.A.tenantId, 'corr_fbk_test', now);
const publish = (appId: string, to?: string, from?: string) =>
  createFeedbackSubscriber(deps())(ctxAt(DISBURSED_AT), event(appId, to, from));

/** A sender that answers per channel and remembers what it was asked. */
function fakeSender(answers: Partial<Record<MessageChannel, AutomatedSendResult>>) {
  const calls: AutomatedSendRequest[] = [];
  return {
    calls,
    async send(_tx: unknown, req: AutomatedSendRequest): Promise<AutomatedSendResult> {
      calls.push(req);
      return answers[req.channel] ?? { kind: 'SKIPPED', reason: 'NO_TEMPLATE' };
    },
  };
}
const SENT: AutomatedSendResult = {
  kind: 'SENT',
  messageId: 'msg_fbk_synthetic',
  status: 'SENT',
  failureReason: null,
  replayed: false,
};

async function runJob(
  requestId: string,
  sender: ReturnType<typeof fakeSender>,
  now = new Date(),
  reschedules = 0,
) {
  const d = deps();
  return d.txRunner.withTenantTx(ctxAt(now), (tx) =>
    runFeedbackJob(d, sender, tx, env.A.tenantId, { requestId, reschedules }, now),
  );
}
const requestOf = async (appId: string) =>
  (await q(`select * from app.feedback_request where application_id = $1`, [appId])).rows[0];

async function settings(body: Record<string, unknown>) {
  const cur = await request(owner()).get('/v1/feedback/settings');
  return request(owner()).put('/v1/feedback/settings').set('If-Match', String(cur.headers.etag)).send(body);
}

/** A sent request and its link token, ready for the customer. */
async function sentRequest(): Promise<{ appId: string; requestId: string; token: string }> {
  const appId = await disbursedApplication();
  await publish(appId);
  const row = await requestOf(appId);
  const sender = fakeSender({ WHATSAPP: SENT });
  expect(await runJob(row.id, sender)).toBe('SENT');
  const url = sender.calls[0]!.extraVariables!.feedbackTokenLink!;
  return { appId, requestId: row.id, token: url.split('/').pop()! };
}
const answer = (token: string, body: Record<string, unknown>) =>
  request(owner()).post(`/public/v1/feedback/${token}`).send(body);

beforeAll(async () => {
  env = await startIsolationEnv();
  const t = env.A;
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
           values ('lnd_fbk_int', $1, 'Synthetic Feedback Bank', 'BANK', 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
           values ('prd_fbk_int', $1, 'lnd_fbk_int', 'PL', 'PL', '{SALARIED}', false, 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                                  tenure_min_months, tenure_max_months, created_by)
           values ('prv_fbk_int', $1, 'prd_fbk_int', 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status,
                                         created_by, updated_by)
           values ('emp_fbk_int', $1, $2, 'lnd_fbk_int', 'DSA-FBK', daterange('2026-01-01', '2027-12-31'), '{PL}', 'ACTIVE', 'iso', 'iso')`,
    [t.tenantId, t.orgId],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-FBK customer feedback', () => {
  it('TEST-FBK-01 nothing is booked while feedback is off, and it cannot be switched on without a link address', async () => {
    const appId = await disbursedApplication();
    await publish(appId);
    expect(await requestOf(appId)).toBeUndefined();

    const off = await request(owner()).get('/v1/feedback/settings');
    expect(off.body).toEqual({ enabled: false, delayDays: 3, linkBaseUrl: null, version: 0 });
    const noLink = await settings({ enabled: true });
    expect(noLink.status).toBe(422);
    const bad = await settings({ enabled: true, linkBaseUrl: 'https://crm.synthetic.example/path' });
    expect(bad.status).toBe(422);
    const on = await settings({ enabled: true, linkBaseUrl: BASE });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, delayDays: 3, linkBaseUrl: BASE, version: 1 });
    const stale = await request(owner())
      .put('/v1/feedback/settings')
      .set('If-Match', '"0"')
      .send({ delayDays: 5 });
    expect(stale.status).toBe(409);
    const noPerm = await request(as(env.A.userIds[1], ['report.read'])).get('/v1/feedback/settings');
    expect(noPerm.status).toBe(403);
  });

  it('TEST-FBK-02 a fully disbursed application books exactly one request and one job, delayDays after disbursement', async () => {
    const appId = await disbursedApplication();
    await publish(appId, 'SANCTIONED', 'SUBMITTED');
    expect(await requestOf(appId)).toBeUndefined();
    await publish(appId);
    await publish(appId);
    const rows = (await q(`select * from app.feedback_request where application_id = $1`, [appId])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'SCHEDULED',
      branch_id: env.A.branchId,
      owner_user_id: env.A.userIds[1],
      lender_id: 'lnd_fbk_int',
    });
    expect(new Date(rows[0].scheduled_for).toISOString()).toBe(at(3));
    expect(new Date(rows[0].expires_at).toISOString()).toBe(at(17));
    const jobs = (
      await q(
        `select run_at from app.job_queue where job_type = 'FEEDBACK_REQUEST' and payload->>'requestId' = $1`,
        [rows[0].id],
      )
    ).rows;
    expect(jobs).toHaveLength(1);
    expect(new Date(jobs[0].run_at).toISOString()).toBe(at(3));
  });

  it('TEST-FBK-03 the job tries WhatsApp, SMS, then email, and the first that sends wins with a signed link', async () => {
    const appId = await disbursedApplication();
    await publish(appId);
    const row = await requestOf(appId);
    const sender = fakeSender({ SMS: { kind: 'SKIPPED', reason: 'CONSENT_REQUIRED' }, EMAIL: SENT });
    expect(await runJob(row.id, sender)).toBe('SENT');
    expect(sender.calls.map((c) => c.channel)).toEqual(['WHATSAPP', 'SMS', 'EMAIL']);
    expect(new Set(sender.calls.map((c) => c.idempotencyKey)).size).toBe(3);
    for (const c of sender.calls) {
      expect(c).toMatchObject({
        templateCode: 'feedback.request',
        subjectType: 'LOAN_APPLICATION',
        subjectId: appId,
      });
    }
    const url = sender.calls[2]!.extraVariables!.feedbackTokenLink!;
    expect(url.startsWith(`${BASE}/feedback/`)).toBe(true);
    const after = await requestOf(appId);
    expect(after).toMatchObject({ status: 'SENT', channel: 'EMAIL', message_id: 'msg_fbk_synthetic' });
    expect(after.token_hash).toBe(feedbackTokenHash(url.split('/').pop()!));
    // Run again: the request is no longer SCHEDULED, so nothing is sent twice.
    const again = fakeSender({ WHATSAPP: SENT });
    expect(await runJob(row.id, again)).toBe('NOTHING');
    expect(again.calls).toHaveLength(0);
  });

  it('TEST-FBK-04 with no channel able to send, the request is SKIPPED with the telling reason, never sent', async () => {
    const appId = await disbursedApplication();
    await publish(appId);
    const row = await requestOf(appId);
    const sender = fakeSender({ SMS: { kind: 'SKIPPED', reason: 'CONSENT_WITHDRAWN' } });
    expect(await runJob(row.id, sender)).toBe('SKIPPED');
    expect(await requestOf(appId)).toMatchObject({
      status: 'SKIPPED',
      skip_reason: 'CONSENT_WITHDRAWN',
      token_hash: null,
    });
  });

  it('TEST-FBK-05 quiet hours book the job again and keep the request waiting', async () => {
    const appId = await disbursedApplication();
    await publish(appId);
    const row = await requestOf(appId);
    const later = new Date(Date.now() + 8 * 3600_000);
    const sender = fakeSender({ WHATSAPP: { kind: 'RESCHEDULE', reason: 'QUIET_HOURS', runAt: later } });
    expect(await runJob(row.id, sender)).toBe('RESCHEDULED');
    expect((await requestOf(appId)).status).toBe('SCHEDULED');
    const jobs = (
      await q(
        `select payload from app.job_queue where job_type = 'FEEDBACK_REQUEST' and payload->>'requestId' = $1 order by run_at`,
        [row.id],
      )
    ).rows;
    expect(jobs.map((j) => j.payload.reschedules).sort()).toEqual([0, 1]);
  });

  it('TEST-FBK-06 the customer sees the question and answers once; a second answer is refused', async () => {
    const { requestId, token } = await sentRequest();
    const view = await request(owner()).get(`/public/v1/feedback/${token}`);
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    expect(view.body).toMatchObject({ answered: false, question: expect.stringContaining('recommend') });
    expect(view.body.businessName).toBeTruthy();
    const first = await answer(token, { score: 9, comment: 'Quick and polite service' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await answer(token, { score: 2 });
    expect(second.status).toBe(410);
    const rows = (
      await q(`select score, review_state from app.feedback_response where request_id = $1`, [requestId])
    ).rows;
    expect(rows).toEqual([{ score: 9, review_state: 'NONE' }]);
    expect(
      (await q(`select status from app.feedback_request where id = $1`, [requestId])).rows[0].status,
    ).toBe('ANSWERED');
    expect((await request(owner()).get(`/public/v1/feedback/${token}`)).body.answered).toBe(true);
    // The audit keeps the score, never the comment.
    const audit = (
      await q(`select after from app.audit_event where action = 'feedback.answered' and entity_id = $1`, [
        requestId,
      ])
    ).rows;
    expect(JSON.stringify(audit)).not.toContain('polite');
  });

  it('TEST-FBK-07 a tampered, foreign or expired link gets 410', async () => {
    const { token } = await sentRequest();
    const [body, sig] = token.split('.');
    expect((await request(owner()).get(`/public/v1/feedback/${body}.${sig!.slice(0, -2)}xx`)).status).toBe(
      410,
    );
    expect((await request(owner()).get(`/public/v1/feedback/not-a-token`)).status).toBe(410);
    // A request whose link has expired, though the token is still genuine.
    const other = await sentRequest();
    await q(
      `update app.feedback_request set expires_at = now() - interval '1 minute', scheduled_for = now() - interval '2 days',
                                             disbursed_at = now() - interval '3 days' where id = $1`,
      [other.requestId],
    );
    expect((await answer(other.token, { score: 8 })).status).toBe(410);
  });

  it('TEST-FBK-08 a comment with a PAN or an account number is refused and nothing is stored', async () => {
    const { requestId, token } = await sentRequest();
    for (const comment of ['My PAN is ABCDE1234F', 'Account 501009876543 was wrong']) {
      const res = await answer(token, { score: 3, comment });
      expect(res.status).toBe(422);
    }
    expect(
      (await q(`select count(*)::int as n from app.feedback_response where request_id = $1`, [requestId]))
        .rows[0].n,
    ).toBe(0);
  });

  it('TEST-FBK-09 only a score of 6 or less with a comment goes to the review list, and a person decides it once', async () => {
    const low = await sentRequest();
    expect((await answer(low.token, { score: 4, comment: 'Nobody called me back for a week' })).status).toBe(
      201,
    );
    const quiet = await sentRequest();
    expect((await answer(quiet.token, { score: 5 })).status).toBe(201);

    const list = await request(owner()).get('/v1/feedback-reviews');
    expect(list.status).toBe(200);
    const item = list.body.data.find((d: { applicationId: string }) => d.applicationId === low.appId);
    expect(item).toMatchObject({
      score: 4,
      reviewState: 'TO_REVIEW',
      comment: 'Nobody called me back for a week',
    });
    expect(list.body.data.some((d: { applicationId: string }) => d.applicationId === quiet.appId)).toBe(
      false,
    );

    const reader = await request(as(env.A.userIds[1], ['report.read']))
      .post(`/v1/feedback-reviews/${item.id}`)
      .set('If-Match', `"${item.version}"`)
      .send({ outcome: 'DISMISSED', reason: 'Called back the same day' });
    expect(reader.status).toBe(403);
    const done = await request(owner())
      .post(`/v1/feedback-reviews/${item.id}`)
      .set('If-Match', `"${item.version}"`)
      .send({ outcome: 'DISMISSED', reason: 'Called back the same day' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ reviewState: 'DISMISSED', reviewReason: 'Called back the same day' });
    const twice = await request(owner())
      .post(`/v1/feedback-reviews/${item.id}`)
      .set('If-Match', `"${done.body.version}"`)
      .send({ outcome: 'RAISED', complaintId: 'grv_01JABCDEFGHJKMNPQRSTVWXYZ0' });
    expect(twice.status).toBe(409);
  });

  it('TEST-FBK-10 the report counts sent and answered within the caller’s reach', async () => {
    const res = await request(owner()).get('/v1/feedback/report?groupBy=BRANCH');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = res.body.rows.find((r: { key: string }) => r.key === env.A.branchId);
    expect(row.label).not.toBe(env.A.branchId);
    expect(row.responses).toBe(res.body.total.responses);
    expect(row.distribution.reduce((a: number, b: number) => a + b, 0)).toBe(row.responses);
    expect(row.sent).toBeGreaterThanOrEqual(row.responses);
    expect(row.responses).toBeGreaterThanOrEqual(3);
    expect(row.nps).toBe(Math.round(((row.promoters - row.detractors) / row.responses) * 100));

    const byRm = await request(owner()).get('/v1/feedback/report?groupBy=RM');
    expect(byRm.body.rows.map((r: { key: string }) => r.key)).toEqual([env.A.userIds[1]]);
    const byLender = await request(owner()).get('/v1/feedback/report?groupBy=LENDER');
    expect(byLender.body.rows).toHaveLength(1);
    expect(byLender.body.rows[0]).toMatchObject({ key: 'lnd_fbk_int', label: 'Synthetic Feedback Bank' });

    // A branch manager of another branch sees nothing; an RM with own reach sees only their own customers.
    const elsewhere = await request(
      as(env.A.userIds[0], ['report.read'], { scope: 'BRANCH', branchIds: ['br_fbk_elsewhere'] }),
    ).get('/v1/feedback/report');
    expect(elsewhere.body.total.responses).toBe(0);
    const rmOwn = await request(as(env.A.userIds[1], ['report.read'], { scope: 'OWN' })).get(
      '/v1/feedback/report',
    );
    expect(rmOwn.body.total.responses).toBe(res.body.total.responses);
    const otherRm = await request(as(env.A.userIds[0], ['report.read'], { scope: 'OWN' })).get(
      '/v1/feedback/report',
    );
    expect(otherRm.body.total.responses).toBe(0);
  });

  it('TEST-FBK-11 a request still waiting when the owner switches feedback off is skipped, not sent', async () => {
    const appId = await disbursedApplication();
    await publish(appId);
    const row = await requestOf(appId);
    expect((await settings({ enabled: false })).status).toBe(200);
    const sender = fakeSender({ WHATSAPP: SENT });
    expect(await runJob(row.id, sender)).toBe('SKIPPED');
    expect(sender.calls).toHaveLength(0);
    expect(await requestOf(appId)).toMatchObject({ status: 'SKIPPED', skip_reason: 'FEATURE_OFF' });
  });
});
