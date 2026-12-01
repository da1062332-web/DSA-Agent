// TEST-SEC-001 cases for the lender API connector (owner: Prathamesh, MOD-INT, task P4-11): API-LAC-001 GET /v1/lenders/{id}/api-connection, API-LAC-002 PUT the
// same, API-LAC-003 POST .../test, API-LAC-004 GET /v1/lender-cases/{id}/api-status and API-LAC-005 POST /v1/lender-cases/{id}/api-push. Tenant B holds every
// permission and still must not read or change tenant A's lender connection, ask A's lender anything or push A's case, and nothing about A may change.
// Tenant A reaches its own lender and case as a control, so a 404 for B cannot be a route that is simply broken. The seeded connection uses the simulated
// provider, so no lender is ever called (the test button answers from the mock).
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

const PERMS: PermissionCode[] = [
  ...ALL_ADMIN,
  'integration.read',
  'integration.manage',
  'lender_case.read',
  'lender_case.submit',
];
const MAP = { Approved: 'SANCTIONED', 'In Process': 'UNDER_PROCESSING' };

let env: IsolationEnv;
beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ('lnd_isolac_a1', $1, 'Isolation Lender', 'BANK', $2, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.lender_api_connection (id, tenant_id, lender_id, provider, environment, credentials_ref, config, status_map, webhook_path_id, active, created_by, updated_by)
     values ('lac_isolac_a1', $1, 'lnd_isolac_a1', 'MOCK', 'SANDBOX', $2, '{"apiEndpoint":"https://api.lender-iso.example.test"}'::jsonb, $3::jsonb,
             'lw_isolacabcdefghijklmnopqrstuvwxyz', true, $4, $4)`,
    [a.tenantId, `vault://tenants/${a.tenantId}/sandbox/lender-iso/credentials`, JSON.stringify(MAP), u],
  );
  // A submitted case of that lender, without the application, product and empanelment rows it would normally rest on (not under test).
  await q('set session_replication_role = replica', []);
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status, submission_channel, submitted_at, created_by, updated_by)
     values ('lc_isolac_a1', $1, 'app_isolac_a1', 'lnd_isolac_a1', 'prv_isolac_a1', 'emp_isolac_a1', 1, 'SUBMITTED', 'API', now(), $2, $2)`,
    [a.tenantId, u],
  );
  await q('set session_replication_role = origin', []);
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const asA = () => request(env.appAs(env.A, PERMS));
const asB = () => request(env.appAs(env.B, PERMS));
const connectionRow = async () =>
  (await env.admin.query(`select * from app.lender_api_connection where lender_id = 'lnd_isolac_a1'`)).rows;
const jobs = async () =>
  (await env.admin.query(`select count(*)::int as n from job_queue where job_type = 'LENDER_API_PUSH'`))
    .rows[0].n as number;
const put = (over: Record<string, unknown> = {}) => ({
  provider: 'LENDER_REST',
  environment: 'SANDBOX',
  credentialsRef: `vault://tenants/${env.B.tenantId}/sandbox/lender-iso/credentials`,
  config: { apiEndpoint: 'https://api.lender-iso.example.test' },
  statusMap: MAP,
  active: true,
  ...over,
});

describe('TEST-SEC-001 lender API connector: tenants never cross', () => {
  it("API-LAC-001: tenant B cannot read tenant A's lender connection (404, not 403), and the answer names nothing of A", async () => {
    const res = await asB().get('/v1/lenders/lnd_isolac_a1/api-connection');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.text).not.toContain(env.A.tenantId);
    expect(res.text).not.toContain('lw_isolac');
  });

  it('API-LAC-001: control: tenant A reads its own connection, which holds a vault reference and the webhook path and no credential', async () => {
    const res = await asA().get('/v1/lenders/lnd_isolac_a1/api-connection');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      lenderId: 'lnd_isolac_a1',
      provider: 'MOCK',
      active: true,
      statusMap: MAP,
    });
    expect(res.body.webhookPath).toBe('/public/v1/lender-api/webhooks/lw_isolacabcdefghijklmnopqrstuvwxyz');
    expect(res.headers.etag).toBe('"0"');
    expect(Object.keys(res.body).join(' ')).not.toMatch(/secret|password|apiKey|token/i);
  });

  it("API-LAC-002: tenant B cannot create or replace a connection for tenant A's lender (404), and tenant A's connection is unchanged", async () => {
    const before = await connectionRow();
    const res = await asB()
      .put('/v1/lenders/lnd_isolac_a1/api-connection')
      .set('If-Match', '"0"')
      .send(put());
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(await connectionRow()).toEqual(before);
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from app.lender_api_connection where tenant_id = $1`,
          [env.B.tenantId],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it("API-LAC-002: control: tenant A cannot save a credential reference that is another tenant's (422), and can save its own", async () => {
    const foreign = await asA()
      .put('/v1/lenders/lnd_isolac_a1/api-connection')
      .set('If-Match', '"0"')
      .send(put({ credentialsRef: `vault://tenants/${env.B.tenantId}/sandbox/lender-iso/credentials` }));
    expect(foreign.status).toBe(422);
    expect(foreign.body.error.details[0]).toMatchObject({
      field: 'credentialsRef',
      issue: 'NOT_THIS_TENANTS_REFERENCE',
    });
    const own = await asA()
      .put('/v1/lenders/lnd_isolac_a1/api-connection')
      .set('If-Match', '"0"')
      .send(
        put({
          provider: 'MOCK',
          credentialsRef: `vault://tenants/${env.A.tenantId}/sandbox/lender-iso/credentials`,
        }),
      );
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.headers.etag).toBe('"1"');
  });

  it("API-LAC-003: tenant B cannot test tenant A's lender connection (404)", async () => {
    const before = await connectionRow();
    const res = await asB()
      .post('/v1/lenders/lnd_isolac_a1/api-connection/test')
      .set('Idempotency-Key', 'idem_isolac_b_test')
      .send({});
    expect(res.status).toBe(404);
    expect(await connectionRow()).toEqual(before);
  });

  it('API-LAC-003: control: tenant A reaches its own connection (the test button answers; the lender is not real here, so it is a 200 that says not healthy or healthy, never a 404)', async () => {
    const res = await asA()
      .post('/v1/lenders/lnd_isolac_a1/api-connection/test')
      .set('Idempotency-Key', 'idem_isolac_a_test')
      .send({});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(typeof res.body.healthy).toBe('boolean');
  });

  it("API-LAC-004: tenant B cannot read the API status of tenant A's case (404)", async () => {
    const res = await asB().get('/v1/lender-cases/lc_isolac_a1/api-status');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.text).not.toContain('MOCK');
  });

  it("API-LAC-004: control: tenant A reads its own case's API status", async () => {
    const res = await asA().get('/v1/lender-cases/lc_isolac_a1/api-status');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ connected: true, provider: 'MOCK', status: 'SUBMITTED' });
  });

  it("API-LAC-005: tenant B cannot push tenant A's case (404) and no job is booked; tenant A can (202)", async () => {
    const before = await jobs();
    const res = await asB()
      .post('/v1/lender-cases/lc_isolac_a1/api-push')
      .set('Idempotency-Key', 'idem_isolac_b_push')
      .send({});
    expect(res.status).toBe(404);
    expect(await jobs()).toBe(before);
    const control = await asA()
      .post('/v1/lender-cases/lc_isolac_a1/api-push')
      .set('Idempotency-Key', 'idem_isolac_a_push')
      .send({});
    expect(control.status, JSON.stringify(control.body)).toBe(202);
    expect(await jobs()).toBe(before + 1);
  });
});
