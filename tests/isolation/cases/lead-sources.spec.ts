// TEST-SEC-001 cases for crm/leads, P4-02 lead-capture connectors and the lead score (owner: Bhushan).
// API-LSC-001..005 and the score sort of API-LEAD-002: tenant B holds integration.manage and lead.read and still never sees, edits,
// re-keys or reads the events of tenant A's connector, never puts a connector in tenant A's branch, and never sees tenant A's scored
// leads; tenant A's rows stay exactly as they were.
import type { PermissionCode } from '@dsa/contracts';
import { DEFAULT_LEAD_FIELD_MAPPINGS } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../apps/api/src/app';
import { createTxRunner } from '../../../apps/api/src/kernel-min/tx-runner';
import { createProductionDeps } from '../../../apps/api/src/wiring';
import { fakeAuth, testPrincipal } from '../../../apps/api/test/support/fake-auth';
import { startIsolationEnv, type IsolationEnv, type TenantFixture } from '../harness';

let env: IsolationEnv;
const CONNECTOR_A = 'lsc_01JP402S0ZATE0NA0000000000';
const EVENT_A = 'lse_01JP402S0ZATE0NA0000000000';
const LEAD_A = 'lead_iso_p402_a';
const SEALED_A = 'c2VhbGVkLXN5bnRoZXRpYy1zZWNyZXQtb2YtdGVuYW50LWEtb25seS0wMQ==';
const codes: PermissionCode[] = ['integration.manage', 'lead.read'];
const key = () => `iso_p402_${Math.random().toString(36).slice(2, 10)}`;

// The connector routes seal secrets with the deployment secret, which the plain isolation deps do not carry.
const appAs = (t: TenantFixture) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db), {
      documentLinkSecret: 'iso-deployment-secret-0123456789abcdef',
    }),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: t.userIds[0],
        tenantId: t.tenantId,
        primaryBranchId: t.branchId,
        grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      }),
    ),
  });

const connectorA = async () =>
  (
    await env.admin.query(
      `select name, active, secret_sealed, lock_version from app.lead_source_connector where id = $1`,
      [CONNECTOR_A],
    )
  ).rows[0];

beforeAll(async () => {
  env = await startIsolationEnv();
  const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
  await q(
    `insert into app.lead_source_connector (id, tenant_id, name, provider, secret_sealed, secret_hint, field_mapping, branch_id,
                                            product_category, notice_version, created_by, updated_by)
     values ($1, $2, 'Tenant A Facebook', 'FACEBOOK', $3, 'aaaa', $4::jsonb, $5, 'PL', 'FB-1', 'iso', 'iso')`,
    [
      CONNECTOR_A,
      env.A.tenantId,
      SEALED_A,
      JSON.stringify(DEFAULT_LEAD_FIELD_MAPPINGS.FACEBOOK),
      env.A.branchId,
    ],
  );
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                           created_by, updated_by, score, score_reasons)
     values ($1, $2, $3, 'Synthetic Ad Lead', '+919876502201', decode('2201', 'hex'), 'PL', 'FACEBOOK', $4, 'iso', 'iso', 99,
             '[{"code":"SOURCE","points":15,"label":"Source: Facebook"}]')`,
    [LEAD_A, env.A.tenantId, env.A.branchId, env.A.userIds[0]],
  );
  await q(
    `insert into app.lead_source_event (id, tenant_id, connector_id, provider_event_id, status, lead_id)
     values ($1, $2, $3, 'fb_iso_a_1', 'CREATED', $4)`,
    [EVENT_A, env.A.tenantId, CONNECTOR_A, LEAD_A],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 lead-capture connectors: tenants never cross', () => {
  it('API-LSC-001: tenant B lists none of tenant A’s connectors', async () => {
    const res = await request(appAs(env.B)).get('/v1/lead-sources');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain(CONNECTOR_A);
  });

  it('API-LSC-003: tenant B cannot edit or switch off a tenant A connector (404, unchanged)', async () => {
    const res = await request(appAs(env.B))
      .patch(`/v1/lead-sources/${CONNECTOR_A}`)
      .set('If-Match', '"1"')
      .send({ active: false, name: 'Changed by B' });
    expect(res.status).toBe(404);
    expect(await connectorA()).toEqual({
      name: 'Tenant A Facebook',
      active: true,
      secret_sealed: SEALED_A,
      lock_version: 1,
    });
  });

  it('API-LSC-004: tenant B cannot replace a tenant A secret (404, unchanged, no secret answered)', async () => {
    const res = await request(appAs(env.B))
      .post(`/v1/lead-sources/${CONNECTOR_A}/secret`)
      .set('If-Match', '"1"')
      .send({ secret: 'b_tries_this_secret_0123' });
    expect(res.status).toBe(404);
    expect(res.body.signingSecret).toBeUndefined();
    expect((await connectorA()).secret_sealed).toBe(SEALED_A);
  });

  it('API-LSC-005: tenant B cannot read a tenant A connector’s events (404, nothing echoed)', async () => {
    const res = await request(appAs(env.B)).get(`/v1/lead-sources/${CONNECTOR_A}/events`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(EVENT_A);
    expect(JSON.stringify(res.body)).not.toContain(LEAD_A);
  });

  it('API-LSC-002: tenant B cannot put a connector in tenant A’s branch; its own connector belongs to tenant B only', async () => {
    const body = {
      name: 'Tenant B JustDial',
      provider: 'JUSTDIAL',
      productCategory: 'BL',
      noticeVersion: 'JD-1',
      fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.JUSTDIAL,
    };
    const cross = await request(appAs(env.B))
      .post('/v1/lead-sources')
      .set('Idempotency-Key', key())
      .send({ ...body, branchId: env.A.branchId });
    expect(cross.status).toBe(422);
    const own = await request(appAs(env.B))
      .post('/v1/lead-sources')
      .set('Idempotency-Key', key())
      .send({ ...body, branchId: env.B.branchId });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    const rows = await env.admin.query(
      `select tenant_id, branch_id from app.lead_source_connector where name = 'Tenant B JustDial'`,
    );
    expect(rows.rows).toEqual([{ tenant_id: env.B.tenantId, branch_id: env.B.branchId }]);
    const listA = await request(appAs(env.A)).get('/v1/lead-sources');
    expect(JSON.stringify(listA.body)).not.toContain(own.body.id);
  });

  it('API-LEAD-002: the score sort never shows tenant B a tenant A lead, however high its score', async () => {
    const res = await request(appAs(env.B)).get('/v1/leads?sort=-score&limit=200');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(LEAD_A);
  });
});
