// TEST-SEC-001 cases for lender status from email (task F-05; MOD-INT, Prathamesh's lane, built by Dipanshu): API-LEM-001 GET /v1/lender-email/inbox,
// API-LEM-002 POST /v1/lender-email/inbox/secret, API-LEM-003 PUT /v1/lender-email/inbox, API-LEM-004 and API-LEM-005 GET and PUT
// /v1/lenders/{id}/email-rule, API-LEM-006 GET /v1/lender-emails, API-LEM-007 GET /v1/lender-emails/{id}, API-LEM-008 POST .../accept and
// API-LEM-009 POST .../reject. Tenant B holds every permission and still must not read or change tenant A's inbox, rules or emails, and nothing of A
// may change. Tenant A reaches its own rows as a control, so a 404 for B cannot be a route that is simply broken.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

const PERMS: PermissionCode[] = [
  ...ALL_ADMIN,
  'integration.read',
  'integration.manage',
  'lender_case.read',
  'lender_case.update_status',
];
const LENDER = 'lnd_isolem_a1';
const EMAIL = 'lme_01HQ7A00000000000000000E01';
const RULE = {
  senderDomain: 'lender-iso.example.com',
  referencePattern: 'ISO-\\d+',
  statusWords: { sanctioned: 'SANCTIONED' },
  automatic: true,
  active: true,
};

let env: IsolationEnv;
beforeAll(async () => {
  env = await startIsolationEnv();
  // The deployment secret the inbox secret is sealed with; the harness deps are shared by every app it builds.
  env.deps.documentLinkSecret = 'isolation-lender-email-deployment-secret-0001';
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Isolation Email Lender', 'BANK', $3, $3)`,
    [LENDER, a.tenantId, u],
  );
  await q(
    `insert into app.lender_email_rule (id, tenant_id, lender_id, sender_domain, reference_pattern, status_words, automatic, active, created_by, updated_by)
     values ('ler_01HQ7A00000000000000000R01', $1, $2, 'lender-iso.example.com', 'ISO-\\d+', '{"sanctioned":"SANCTIONED"}'::jsonb, true, true, $3, $3)`,
    [a.tenantId, LENDER, u],
  );
  await q(
    `insert into app.inbound_lender_email (id, tenant_id, message_id, inbound_webhook_id, sender_domain, lender_id, rule_id, parsed_status,
                                           excerpt_masked, state, outcome, created_by, updated_by)
     values ($1, $2, '<iso-1@lender-iso.example.com>', 'iwh_isolem_a1', 'lender-iso.example.com', $3, 'ler_01HQ7A00000000000000000R01',
             'SANCTIONED', 'ISO-77 sanctioned', 'PENDING', 'NO_REFERENCE', $4, $4)`,
    [EMAIL, a.tenantId, LENDER, u],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const asA = () => request(env.appAs(env.A, PERMS));
const asB = () => request(env.appAs(env.B, PERMS));
const emailState = async () =>
  (await env.admin.query(`select state, lock_version from app.inbound_lender_email where id = $1`, [EMAIL]))
    .rows[0];

describe('TEST-SEC-001 lender email: tenants never cross', () => {
  it("API-LEM-004 API-LEM-005: tenant B cannot read or set tenant A's lender rule (404), and A's rule is unchanged; A reads its own (control)", async () => {
    const own = await asA().get(`/v1/lenders/${LENDER}/email-rule`);
    expect(own.status).toBe(200);
    const read = await asB().get(`/v1/lenders/${LENDER}/email-rule`);
    expect(read.status).toBe(404);
    const put = await asB()
      .put(`/v1/lenders/${LENDER}/email-rule`)
      .set('If-Match', String(own.headers.etag))
      .send({ ...RULE, automatic: false });
    expect(put.status).toBe(404);
    const after = await env.admin.query(
      `select automatic, lock_version from app.lender_email_rule where lender_id = $1`,
      [LENDER],
    );
    expect(after.rows[0]).toEqual({ automatic: true, lock_version: 0 });
  });

  it("API-LEM-006 API-LEM-007: tenant B never sees tenant A's emails, in the queue or by id", async () => {
    const own = await asA().get(`/v1/lender-emails/${EMAIL}`);
    expect(own.status).toBe(200);
    expect((await asB().get(`/v1/lender-emails/${EMAIL}`)).status).toBe(404);
    const list = await asB().get('/v1/lender-emails');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(EMAIL);
    expect(JSON.stringify(list.body)).not.toContain('lender-iso.example.com');
  });

  it("API-LEM-008 API-LEM-009: tenant B cannot accept or reject tenant A's email, even with the right version, and it stays PENDING", async () => {
    const before = await emailState();
    const accept = await asB()
      .post(`/v1/lender-emails/${EMAIL}/accept`)
      .set('If-Match', `"${before.lock_version}"`)
      .send({});
    expect(accept.status).toBe(404);
    const reject = await asB()
      .post(`/v1/lender-emails/${EMAIL}/reject`)
      .set('If-Match', `"${before.lock_version}"`)
      .send({});
    expect(reject.status).toBe(404);
    expect(await emailState()).toEqual(before);
  });

  it("API-LEM-011: tenant B's service state never counts tenant A's emails", async () => {
    const own = await asA().get('/v1/lender-email/status');
    expect(own.status).toBe(200);
    expect(own.body.lastReceivedAt).not.toBeNull();
    const other = await asB().get('/v1/lender-email/status');
    expect(other.body).toEqual({ configured: false, active: false, lastReceivedAt: null });
  });

  it("API-LEM-001 API-LEM-002 API-LEM-003: each tenant has its own inbox; B's secret and switch never touch A's", async () => {
    const aIssued = await asA().post('/v1/lender-email/inbox/secret').send({});
    expect(aIssued.status).toBe(200);
    const bRead = await asB().get('/v1/lender-email/inbox');
    expect(bRead.body).toMatchObject({ configured: false });
    const bIssued = await asB().post('/v1/lender-email/inbox/secret').send({});
    expect(bIssued.status).toBe(200);
    expect(bIssued.body.inboundPath).not.toBe(aIssued.body.inboundPath);
    const bOff = await asB()
      .put('/v1/lender-email/inbox')
      .set('If-Match', `"${bIssued.body.version}"`)
      .send({ active: false });
    expect(bOff.status).toBe(200);
    const aInbox = await asA().get('/v1/lender-email/inbox');
    expect(aInbox.body).toMatchObject({
      active: true,
      secretHint: String(aIssued.body.signingSecret).slice(-4),
    });
  });
});
