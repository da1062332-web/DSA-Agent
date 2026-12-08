// TEST-SEC-001 cases for customer feedback (task F-07, migration 0177): FBK-GET-FEEDBACK-SETTINGS, FBK-PUT-FEEDBACK-SETTINGS,
// FBK-GET-FEEDBACK-REPORT, FBK-GET-FEEDBACK-REVIEWS, FBK-POST-FEEDBACK-REVIEWS-BY-ID, FBK-GET-PUBLIC-FEEDBACK and FBK-POST-PUBLIC-FEEDBACK.
// Tenant B holds every permission it could need and can neither read nor change tenant A's settings, answers or reviews. A customer's answer
// lands in the tenant of its signed link and nowhere else.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FeedbackLinkSigner, feedbackTokenHash } from '../../../apps/api/src/modules/crm/feedback/link';
import { blindIndexKeys } from '../../../apps/api/src/secrets';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const codes: PermissionCode[] = [...ALL_ADMIN, 'report.read', 'complaint.create'];
const REQ_A = 'fbr_iso_a';
const RESP_A = 'fbk_iso_a';
const REQ_A2 = 'fbr_iso_a2';
let tokenA2 = '';

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.feedback_setting (tenant_id, enabled, delay_days, link_base_url, updated_by)
     values ($1, true, 4, 'https://a.synthetic.example', 'iso')`,
    [a.tenantId],
  );
  for (const [i, app] of ['app_fbk_iso_a', 'app_fbk_iso_a2'].entries()) {
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', 'Synthetic Borrower', $3, 'iso', 'iso')`,
      [`cust_fbk_iso_${i}`, a.tenantId, a.branchId],
    );
    await q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                         sales_owner_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'PL', 300000.00, 'SALARIED', $5, 'iso', 'iso')`,
      [app, a.tenantId, a.branchId, `cust_fbk_iso_${i}`, a.userIds[0]],
    );
  }
  const exp = new Date(Date.now() + 10 * 24 * 3600_000);
  tokenA2 = new FeedbackLinkSigner(blindIndexKeys('HMAC_SECRET').current).sign({
    t: a.tenantId,
    r: REQ_A2,
    e: Math.floor(exp.getTime() / 1000),
  });
  await q(
    `insert into app.feedback_request (id, tenant_id, application_id, branch_id, owner_user_id, status, disbursed_at, scheduled_for,
                                       expires_at, token_hash, channel, sent_at, answered_at, updated_by)
     values ($1, $2, 'app_fbk_iso_a', $3, $4, 'ANSWERED', now() - interval '5 days', now() - interval '2 days', $5,
             $6, 'SMS', now() - interval '2 days', now() - interval '1 day', 'iso'),
            ($7, $2, 'app_fbk_iso_a2', $3, $4, 'SENT', now() - interval '5 days', now() - interval '2 days', $5,
             $8, 'SMS', now() - interval '2 days', null, 'iso')`,
    [REQ_A, a.tenantId, a.branchId, a.userIds[0], exp, 'a'.repeat(64), REQ_A2, feedbackTokenHash(tokenA2)],
  );
  await q(
    `insert into app.feedback_response (id, tenant_id, request_id, score, comment, responded_at, review_state, updated_by)
     values ($1, $2, $3, 3, 'Synthetic slow service', now() - interval '1 day', 'TO_REVIEW', 'iso')`,
    [RESP_A, a.tenantId, REQ_A],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const responseA = async () =>
  (
    await env.admin.query(`select review_state, lock_version from app.feedback_response where id = $1`, [
      RESP_A,
    ])
  ).rows[0];

describe('TEST-SEC-001 customer feedback: tenants never cross', () => {
  it('FBK-GET-FEEDBACK-SETTINGS and FBK-PUT-FEEDBACK-SETTINGS: tenant B reads and writes only its own settings', async () => {
    const read = await request(env.appAs(env.B, codes)).get('/v1/feedback/settings');
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ enabled: false, linkBaseUrl: null });
    const write = await request(env.appAs(env.B, codes))
      .put('/v1/feedback/settings')
      .set('If-Match', '"0"')
      .send({ enabled: true, linkBaseUrl: 'https://b.synthetic.example', delayDays: 9 });
    expect(write.status, JSON.stringify(write.body)).toBe(200);
    const rows = (
      await env.admin.query(`select tenant_id, delay_days from app.feedback_setting order by tenant_id`)
    ).rows;
    expect(rows).toEqual(
      expect.arrayContaining([
        { tenant_id: env.A.tenantId, delay_days: 4 },
        { tenant_id: env.B.tenantId, delay_days: 9 },
      ]),
    );
  });

  it('FBK-GET-FEEDBACK-REPORT: tenant B’s report has none of tenant A’s answers', async () => {
    const b = await request(env.appAs(env.B, codes)).get('/v1/feedback/report?groupBy=BRANCH');
    expect(b.status).toBe(200);
    expect(b.body.total.responses).toBe(0);
    expect(JSON.stringify(b.body)).not.toContain(env.A.branchId);
    const a = await request(env.appAs(env.A, codes)).get('/v1/feedback/report?groupBy=BRANCH');
    expect(a.body.total.responses).toBe(1);
  });

  it('FBK-GET-FEEDBACK-REVIEWS: tenant B does not see tenant A’s low score', async () => {
    const b = await request(env.appAs(env.B, codes)).get('/v1/feedback-reviews');
    expect(b.status).toBe(200);
    expect(b.body.data).toEqual([]);
    const a = await request(env.appAs(env.A, codes)).get('/v1/feedback-reviews');
    expect(a.body.data.map((d: { id: string }) => d.id)).toEqual([RESP_A]);
  });

  it('FBK-POST-FEEDBACK-REVIEWS-BY-ID: tenant B can neither raise nor dismiss tenant A’s low score', async () => {
    for (const body of [
      { outcome: 'DISMISSED', reason: 'Synthetic reason' },
      { outcome: 'RAISED', complaintId: 'grv_01JABCDEFGHJKMNPQRSTVWXYZ0' },
    ]) {
      const res = await request(env.appAs(env.B, codes))
        .post(`/v1/feedback-reviews/${RESP_A}`)
        .set('If-Match', '"0"')
        .send(body);
      expect(res.status).toBe(404);
    }
    expect(await responseA()).toEqual({ review_state: 'TO_REVIEW', lock_version: 0 });
  });

  it('FBK-GET-PUBLIC-FEEDBACK and FBK-POST-PUBLIC-FEEDBACK: tenant A’s link names tenant A and its answer lands there, whoever sends it', async () => {
    const view = await request(env.appAs(env.B, [])).get(`/public/v1/feedback/${tokenA2}`);
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    const tenantA = (
      await env.admin.query(`select legal_name from app.tenant where id = $1`, [env.A.tenantId])
    ).rows[0];
    expect(view.body.businessName).toBe(tenantA.legal_name);
    const sent = await request(env.appAs(env.B, []))
      .post(`/public/v1/feedback/${tokenA2}`)
      .send({ score: 8 });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const rows = (
      await env.admin.query(`select tenant_id from app.feedback_response where request_id = $1`, [REQ_A2])
    ).rows;
    expect(rows).toEqual([{ tenant_id: env.A.tenantId }]);
    const inB = await env.admin.query(
      `select count(*)::int as n from app.feedback_response where tenant_id = $1`,
      [env.B.tenantId],
    );
    expect(inB.rows[0].n).toBe(0);
  });
});
