// TEST-LSC-P402: lead-capture connectors and lead scoring (task P4-02, migration 0114) against a real database with the production
// wiring. An integration manager creates connectors (the generated secret is answered once, never stored plain, never listed); a call
// that fails its signature is 401 with nothing stored; a signed Facebook form event creates the lead "Amit, Pune, personal loan" with
// source FACEBOOK, consent recorded as source-declared and score 72 with its reasons; the same event twice makes one lead; mapping
// errors are kept and listed, not crashed; the lead list sorts by score; a rescore keeps the lead's version; the webhook is rate
// limited. Synthetic data only.
import crypto from 'node:crypto';
import { DEFAULT_LEAD_FIELD_MAPPINGS, type PermissionCode } from '@dsa/contracts';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { errorHandler } from '../src/http/error-handler';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createLeadScoreSubscriber } from '../src/modules/crm/leads/lead-score';
import { createPublicLeadSourceRouter } from '../src/modules/crm/leads/lead-sources';
import { createLeadService } from '../src/modules/crm/leads/router';
import type { ApiDeps } from '../src/modules/types';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
let deps: ApiDeps;
const DEPLOYMENT_SECRET = 'synthetic-deployment-secret-for-lead-source-tests';
const FB_APP_SECRET = 'fb_synthetic_app_secret_0123456789';
const INTEGRATION: PermissionCode[] = ['integration.manage', 'lead.read'];
const key = (l: string) => `p402_${l}_${Math.random().toString(36).slice(2, 10)}`;

const appAs = (codes: PermissionCode[]) =>
  createApp({
    deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: env.A.userIds[0],
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      }),
    ),
  });
const publicApp = () => createApp({ deps, corsAllowedOrigins: [] });

type Connector = {
  id: string;
  lockVersion: number;
  webhookPath: string;
  signingSecret: string | null;
  secretHint: string;
};
let facebook: Connector;
let google: Connector;
let googleSecret = '';

const fbForm = (id: string, over: Record<string, string> = {}) => ({
  id,
  field_data: Object.entries({
    full_name: 'Amit Synthetic',
    phone_number: '+91 98765 41401',
    email: 'amit@example.test',
    post_code: '411001',
    loan_type: 'Personal Loan',
    loan_amount: '3 lakh',
    ...over,
  }).map(([name, v]) => ({ name, values: [v] })),
});
const postFacebook = (connectorId: string, body: unknown, secret = FB_APP_SECRET) => {
  const raw = JSON.stringify(body);
  const sig = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  return request(publicApp())
    .post(`/public/v1/lead-sources/${connectorId}/events`)
    .set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', sig)
    .send(raw);
};
const count = async (text: string, values: unknown[] = []) =>
  Number((await env.admin.query(text, values)).rows[0].n);

beforeAll(async () => {
  env = await startIsolationEnv();
  deps = createProductionDeps(createTxRunner(env.db), { documentLinkSecret: DEPLOYMENT_SECRET });
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-LSC-P402 lead-capture connectors and scoring', () => {
  it('TEST-LSC-P402-01 integration.manage creates connectors; a generated secret is answered once and never stored plain or listed', async () => {
    const fb = await request(appAs(INTEGRATION))
      .post('/v1/lead-sources')
      .set('Idempotency-Key', key('fb'))
      .send({
        name: 'Facebook Pune PL',
        provider: 'FACEBOOK',
        branchId: env.A.branchId,
        campaign: 'Diwali PL',
        noticeVersion: 'FB-2026-10',
        fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.FACEBOOK,
        secret: FB_APP_SECRET,
      });
    expect(fb.status, JSON.stringify(fb.body)).toBe(201);
    expect(fb.body).toMatchObject({
      provider: 'FACEBOOK',
      signingSecret: null,
      secretHint: '6789',
      active: true,
    });
    expect(fb.body.webhookPath).toBe(`/public/v1/lead-sources/${fb.body.id}/events`);
    facebook = fb.body;

    const k = key('google');
    const body = {
      name: 'Google Ads HL',
      provider: 'GOOGLE_ADS',
      branchId: env.A.branchId,
      productCategory: 'HL',
      noticeVersion: 'GADS-2026-10',
      fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.GOOGLE_ADS,
    };
    const g = await request(appAs(INTEGRATION)).post('/v1/lead-sources').set('Idempotency-Key', k).send(body);
    expect(g.status).toBe(201);
    expect(g.body.signingSecret).toMatch(/^lss_[0-9a-f]{48}$/);
    google = g.body;
    googleSecret = g.body.signingSecret;
    // A replay answers the same connector without the secret.
    const replay = await request(appAs(INTEGRATION))
      .post('/v1/lead-sources')
      .set('Idempotency-Key', k)
      .send(body);
    expect(replay.status).toBe(201);
    expect(replay.body).toMatchObject({ id: google.id, signingSecret: null });

    const stored = await env.admin.query(
      `select secret_sealed, secret_hint from app.lead_source_connector where id = $1`,
      [google.id],
    );
    expect(stored.rows[0].secret_sealed).not.toContain(googleSecret);
    expect(stored.rows[0].secret_hint).toBe(googleSecret.slice(-4));
    const idem = await env.admin.query(
      `select response_body::text as b from app.idempotency_key where key = $1`,
      [k],
    );
    expect(idem.rows[0].b).not.toContain(googleSecret);
    const list = await request(appAs(['integration.read'])).get('/v1/lead-sources');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toMatch(
      new RegExp(`${googleSecret}|${FB_APP_SECRET}|secret_sealed|signingSecret`),
    );
    expect(list.body.data).toHaveLength(2);
  });

  it('TEST-LSC-P402-02 without integration.manage: 403 to create; a branch of another tenant is a field error', async () => {
    const res = await request(appAs(['lead.read', 'config.manage']))
      .post('/v1/lead-sources')
      .set('Idempotency-Key', key('noperm'))
      .send({});
    expect(res.status).toBe(403);
    const bad = await request(appAs(INTEGRATION))
      .post('/v1/lead-sources')
      .set('Idempotency-Key', key('branch'))
      .send({
        name: 'Wrong branch',
        provider: 'JUSTDIAL',
        branchId: env.B.branchId,
        productCategory: 'BL',
        noticeVersion: 'JD-1',
        fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.JUSTDIAL,
      });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details[0]).toMatchObject({ field: 'branchId', issue: 'NOT_FOUND' });
  });

  it('TEST-LSC-P402-03 a bad signature, an unknown connector or a forged one all answer 401 and store nothing', async () => {
    const leads = await count(`select count(*) as n from app.lead where tenant_id = $1`, [env.A.tenantId]);
    const bad = await postFacebook(facebook.id, fbForm('fb_bad_1'), 'not_the_app_secret_000000');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('UNAUTHENTICATED');
    const unknown = await postFacebook('lsc_01JP402NKNWN0000000000000Z', fbForm('fb_bad_2'));
    expect(unknown.status).toBe(401);
    const garbage = await postFacebook('../../etc', fbForm('fb_bad_3'));
    expect([401, 404]).toContain(garbage.status);
    expect(await count(`select count(*) as n from app.lead_source_event`)).toBe(0);
    expect(await count(`select count(*) as n from app.lead where tenant_id = $1`, [env.A.tenantId])).toBe(
      leads,
    );
  });

  it('TEST-LSC-P402-04 a signed Facebook form makes "Amit, Pune, personal loan": source FACEBOOK, consent source-declared, score 72', async () => {
    const res = await postFacebook(facebook.id, fbForm('fb_lead_1001'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ received: true, duplicate: false, status: 'CREATED', errors: [] });
    const ev = (
      await env.admin.query(
        `select * from app.lead_source_event where connector_id = $1 and provider_event_id = 'fb_lead_1001'`,
        [facebook.id],
      )
    ).rows[0];
    expect(ev.status).toBe('CREATED');
    expect(JSON.stringify(ev.payload)).not.toMatch(/Amit|98765/);
    const lead = (await env.admin.query(`select * from app.lead where id = $1`, [ev.lead_id])).rows[0];
    expect(lead).toMatchObject({
      source: 'FACEBOOK',
      sub_source: 'Facebook Pune PL',
      campaign: 'Diwali PL',
      product_category: 'PL',
      pincode: '411001',
      created_by: 'SYSTEM:lead-source',
      score: 72,
      lock_version: 0,
    });
    expect(lead.score_reasons.map((r: { code: string }) => r.code)).toContain('PRIME_PINCODE');
    const consent = (
      await env.admin.query(
        `select channel, evidence_ref, notice_version from app.consent_record where subject_id = $1`,
        [ev.lead_id],
      )
    ).rows[0];
    expect(consent).toMatchObject({
      channel: 'WEB_FORM',
      notice_version: 'FB-2026-10',
      evidence_ref: `source-declared:FACEBOOK:${facebook.id}:fb_lead_1001`,
    });
    const view = await request(appAs(INTEGRATION)).get(`/v1/leads/${ev.lead_id}`);
    expect(view.body).toMatchObject({ score: 72, source: 'FACEBOOK' });
    expect(view.body.scoreReasons[0]).toEqual({ code: 'SOURCE', points: 15, label: 'Source: Facebook' });
  });

  it('TEST-LSC-P402-05 the same event twice makes one lead and one event', async () => {
    const again = await postFacebook(facebook.id, fbForm('fb_lead_1001'));
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ received: true, duplicate: true });
    const both = await Promise.all([
      postFacebook(facebook.id, fbForm('fb_lead_1002', { phone_number: '9876541402' })),
      postFacebook(facebook.id, fbForm('fb_lead_1002', { phone_number: '9876541402' })),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both.filter((r) => r.body.duplicate === true)).toHaveLength(1);
    expect(
      await count(
        `select count(*) as n from app.lead_source_event where provider_event_id in ('fb_lead_1001', 'fb_lead_1002')`,
      ),
    ).toBe(2);
    expect(
      await count(
        `select count(*) as n from app.lead where mobile_e164 in ('+919876541401', '+919876541402')`,
      ),
    ).toBe(2);
  });

  it('TEST-LSC-P402-06 mapping errors are kept as REJECTED and listed with field and issue, never the value; nothing crashes', async () => {
    const noMobile = await postFacebook(facebook.id, fbForm('fb_lead_1003', { phone_number: '' }));
    expect(noMobile.status).toBe(200);
    expect(noMobile.body).toMatchObject({
      status: 'REJECTED',
      errors: [{ field: 'mobile', issue: 'REQUIRED' }],
    });
    // A PAN in the name is refused by the ordinary lead create: rejected, and the PAN appears nowhere.
    const pan = await postFacebook(
      facebook.id,
      fbForm('fb_lead_1004', { full_name: 'ABCDE1234F Synthetic', phone_number: '9876541404' }),
    );
    expect(pan.status).toBe(200);
    expect(pan.body.status).toBe('REJECTED');
    expect(pan.body.errors[0].field).toBe('fullName');
    const events = await request(appAs(INTEGRATION)).get(
      `/v1/lead-sources/${facebook.id}/events?status=REJECTED`,
    );
    expect(events.status).toBe(200);
    expect(events.body.data.map((e: { providerEventId: string }) => e.providerEventId).sort()).toEqual([
      'fb_lead_1003',
      'fb_lead_1004',
    ]);
    expect(JSON.stringify(events.body)).not.toMatch(/ABCDE1234F|98765/);
    expect(await count(`select count(*) as n from app.lead where mobile_e164 = '+919876541404'`)).toBe(0);
  });

  it('TEST-LSC-P402-07 Google: the key in the body; a test event is kept and never a lead; the default product fills in', async () => {
    const send = (body: Record<string, unknown>) =>
      request(publicApp()).post(`/public/v1/lead-sources/${google.id}/events`).send(body);
    const columns = [
      { column_id: 'FULL_NAME', string_value: 'Priya Synthetic' },
      { column_id: 'PHONE_NUMBER', string_value: '9876541407' },
    ];
    expect((await send({ lead_id: 'g_1', google_key: 'wrong', user_column_data: columns })).status).toBe(401);
    const test = await send({
      lead_id: 'g_test',
      google_key: googleSecret,
      is_test: true,
      user_column_data: columns,
    });
    expect(test.body).toMatchObject({
      status: 'REJECTED',
      errors: [{ field: 'is_test', issue: 'TEST_EVENT' }],
    });
    const ok = await send({ lead_id: 'g_2', google_key: googleSecret, user_column_data: columns });
    expect(ok.body.status).toBe('CREATED');
    const lead = (
      await env.admin.query(
        `select source, product_category, score from app.lead where mobile_e164 = '+919876541407'`,
      )
    ).rows;
    expect(lead).toEqual([{ source: 'GOOGLE_ADS', product_category: 'HL', score: 16 + 15 + 10 + 5 }]);
  });

  it('TEST-LSC-P402-08 the lead list sorts by score (best first) with a working cursor', async () => {
    const first = await request(appAs(INTEGRATION)).get('/v1/leads?sort=-score&limit=1');
    expect(first.status).toBe(200);
    expect(first.body.data[0].score).toBe(72);
    const next = await request(appAs(INTEGRATION)).get(
      `/v1/leads?sort=-score&limit=1&cursor=${first.body.meta.nextCursor}`,
    );
    expect(next.body.data[0].score).toBeLessThanOrEqual(72);
    expect(next.body.data[0].id).not.toBe(first.body.data[0].id);
  });

  it('TEST-LSC-P402-09 a rescore after a change keeps the version a person holds; the subscriber recomputes it', async () => {
    const lead = (
      await env.admin.query(`select id, lock_version from app.lead where mobile_e164 = '+919876541401'`)
    ).rows[0];
    await env.admin.query(`update app.lead set enquiry_outcome = 'INTERESTED' where id = $1`, [lead.id]);
    const before = (await env.admin.query(`select lock_version from app.lead where id = $1`, [lead.id]))
      .rows[0].lock_version;
    expect(before).toBe(lead.lock_version + 1); // an ordinary change is versioned as before
    const subscriber = createLeadScoreSubscriber(deps);
    await subscriber(
      {
        principal: {
          kind: 'SERVICE',
          id: 'SYSTEM:outbox-relay',
          tenantId: env.A.tenantId,
          primaryBranchId: null,
          managedTeamMemberIds: [],
          queueIds: [],
          grants: [],
          authTime: null,
        },
        correlationId: 'corr_p402',
        now: new Date(),
      },
      {
        id: 'evt_p402',
        type: 'lead.state_changed',
        version: 1,
        tenantId: env.A.tenantId,
        occurredAt: new Date().toISOString(),
        correlationId: 'corr_p402',
        causationId: null,
        chainDepth: 0,
        subject: { type: 'LEAD', id: lead.id },
        data: {},
      },
    );
    const after = (await env.admin.query(`select score, lock_version from app.lead where id = $1`, [lead.id]))
      .rows[0];
    expect(after).toEqual({ score: 87, lock_version: before });
  });

  it('TEST-LSC-P402-14 a lead edit rescores at once; the answer shows the new score and its ETag stays current', async () => {
    const form = fbForm('fb_p402_14', { phone_number: '+91 98765 41414' });
    form.field_data = form.field_data.filter((f) => f.name !== 'email');
    expect((await postFacebook(facebook.id, form)).status).toBe(200);
    const lead = (
      await env.admin.query(
        `select id, score, lock_version from app.lead where mobile_e164 = '+919876541414'`,
      )
    ).rows[0];
    const editor = appAs(['lead.read', 'lead.update']);
    const res = await request(editor)
      .patch(`/v1/leads/${lead.id}`)
      .set('If-Match', `"${lead.lock_version}"`)
      .send({ email: 'amit.edit@example.test' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.score).toBe(lead.score + 5);
    expect(res.body.scoreReasons.map((r: { code: string }) => r.code)).toContain('EMAIL');
    const stored = (
      await env.admin.query(`select score, lock_version from app.lead where id = $1`, [lead.id])
    ).rows[0];
    expect(stored).toEqual({ score: lead.score + 5, lock_version: lead.lock_version + 1 });
    const again = await request(editor)
      .patch(`/v1/leads/${lead.id}`)
      .set('If-Match', String(res.headers.etag))
      .send({ priority: 'HIGH' });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
  });

  it('TEST-LSC-P402-10 PATCH needs If-Match and the current version; deactivating stops the webhook (401)', async () => {
    const stale = await request(appAs(INTEGRATION))
      .patch(`/v1/lead-sources/${facebook.id}`)
      .set('If-Match', '"99"')
      .send({ active: false });
    expect(stale.status).toBe(409);
    const off = await request(appAs(INTEGRATION))
      .patch(`/v1/lead-sources/${facebook.id}`)
      .set('If-Match', `"${facebook.lockVersion}"`)
      .send({ active: false });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.active).toBe(false);
    expect(off.body.lastEventAt).not.toBeNull();
    expect((await postFacebook(facebook.id, fbForm('fb_lead_1009'))).status).toBe(401);
    const audit = await count(
      `select count(*) as n from app.audit_event where entity_id = $1 and action = 'lead_source_connector.deactivated'`,
      [facebook.id],
    );
    expect(audit).toBe(1);
  });

  it('TEST-LSC-P402-11 a new secret: the old one stops working, the new one is answered once', async () => {
    const cur = (await request(appAs(INTEGRATION)).get('/v1/lead-sources')).body.data.find(
      (c: Connector) => c.id === google.id,
    );
    const rotated = await request(appAs(INTEGRATION))
      .post(`/v1/lead-sources/${google.id}/secret`)
      .set('If-Match', `"${cur.lockVersion}"`)
      .send({});
    expect(rotated.status).toBe(200);
    expect(rotated.body.signingSecret).toMatch(/^lss_/);
    expect(rotated.body.signingSecret).not.toBe(googleSecret);
    const columns = [
      { column_id: 'FULL_NAME', string_value: 'Ravi Synthetic' },
      { column_id: 'PHONE_NUMBER', string_value: '9876541411' },
    ];
    const old = await request(publicApp())
      .post(`/public/v1/lead-sources/${google.id}/events`)
      .send({ lead_id: 'g_3', google_key: googleSecret, user_column_data: columns });
    expect(old.status).toBe(401);
    const fresh = await request(publicApp())
      .post(`/public/v1/lead-sources/${google.id}/events`)
      .send({ lead_id: 'g_3', google_key: rotated.body.signingSecret, user_column_data: columns });
    expect(fresh.body.status).toBe('CREATED');
  });

  it('TEST-LSC-P402-12 Facebook subscription handshake answers the challenge only for the connector id as verify token', async () => {
    const fb2 = await request(appAs(INTEGRATION))
      .post('/v1/lead-sources')
      .set('Idempotency-Key', key('fb2'))
      .send({
        name: 'Facebook Mumbai BL',
        provider: 'FACEBOOK',
        branchId: env.A.branchId,
        productCategory: 'BL',
        noticeVersion: 'FB-2026-10',
        fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.FACEBOOK,
        secret: FB_APP_SECRET,
      });
    const id = fb2.body.id as string;
    const ok = await request(publicApp()).get(
      `/public/v1/lead-sources/${id}/events?hub.mode=subscribe&hub.verify_token=${id}&hub.challenge=12345`,
    );
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('12345');
    const no = await request(publicApp()).get(
      `/public/v1/lead-sources/${id}/events?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`,
    );
    expect(no.status).toBe(401);
  });

  it('TEST-LSC-P402-13 the webhook is rate limited: over the limit answers 429 with Retry-After before any check', async () => {
    const app = express();
    app.use(
      express.json({
        verify: (req, _res, buf) => {
          (req as unknown as { rawBody?: Buffer }).rawBody = buf;
        },
      }),
    );
    app.use(createPublicLeadSourceRouter(deps, () => createLeadService(deps), { perMinute: 3 }));
    app.use(errorHandler());
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await request(app)
        .post(`/lead-sources/${google.id}/events`)
        .send({ lead_id: `rl_${i}`, google_key: 'wrong' });
      statuses.push(r.status);
      if (r.status === 429) expect(r.headers['retry-after']).toBeTruthy();
    }
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });
});
