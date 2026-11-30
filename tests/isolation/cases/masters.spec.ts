// TEST-SEC-001 cases for business masters (owner: Vaibhav, task P4-06, migration 0108). A tenant's override of a master list is
// invisible to every other tenant: tenant B neither sees nor resolves tenant A's added value, still sees the value A hid, cannot read
// A's overrides, and cannot change A's override (a PUT from B creates B's own row and leaves A's unchanged).
// The full behaviour is in apps/api/test/masters.int.spec.ts.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const MANAGE: PermissionCode[] = ['config.manage'];

beforeAll(async () => {
  env = await startIsolationEnv();
  const admin = env.appAs(env.A, MANAGE);
  await request(admin)
    .put('/v1/masters/industries/overrides/ISO_ONLY_A')
    .set('If-Match', '0')
    .send({ label: 'Tenant A only', active: true });
  await request(admin)
    .put('/v1/masters/industries/overrides/MANUFACTURING')
    .set('If-Match', '0')
    .send({ label: null, active: false });
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 masters', () => {
  it('API-MST-001/002/003: tenant B does not see, resolve or list tenant A overrides', async () => {
    const b = env.appAs(env.B);
    const list = await request(b).get('/v1/masters/industries?limit=200');
    const codes = list.body.data.map((v: { code: string }) => v.code);
    expect(codes).not.toContain('ISO_ONLY_A');
    expect(codes).toContain('MANUFACTURING');
    expect((await request(b).get('/v1/masters/industries/ISO_ONLY_A')).status).toBe(404);
    expect((await request(b).get('/v1/masters/industries/MANUFACTURING')).body).toMatchObject({
      active: true,
      source: 'PLATFORM',
    });
    expect((await request(b).get('/v1/masters/industries/overrides')).body.data).toEqual([]);
  });

  it("API-MST-004: a PUT from tenant B never touches tenant A's override", async () => {
    const res = await request(env.appAs(env.B, MANAGE))
      .put('/v1/masters/industries/overrides/ISO_ONLY_A')
      .set('If-Match', '0')
      .send({ label: 'Tenant B value', active: false });
    expect(res.status).toBe(201);
    const a = await env.admin.query(
      `select label, is_active, lock_version from app.tenant_master_override where tenant_id = $1 and code = 'ISO_ONLY_A'`,
      [env.A.tenantId],
    );
    expect(a.rows).toEqual([{ label: 'Tenant A only', is_active: true, lock_version: 1 }]);
  });
});
