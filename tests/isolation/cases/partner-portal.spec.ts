// TEST-SEC-001 cases for the partner portal switch (task F-09, migration 0172): PPS-GET-PARTNER-PORTAL-SETTINGS and
// PPS-PUT-PARTNER-PORTAL-SETTINGS. The tenant comes only from the token: tenant B's owner reads and changes tenant B's own setting, never
// tenant A's, and a change in one tenant leaves the other's portal as it was.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const codes: PermissionCode[] = [
  ...ALL_ADMIN,
  'partner_portal.manage',
  'partner_signup.approve',
  'connector.manage',
];
const SECTIONS = {
  submitLeads: true,
  trackCases: true,
  earnings: true,
  rateCard: true,
  disputes: true,
  payoutRequests: true,
  documentUpload: true,
  selfSignUp: false,
};

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const row = async (tenantId: string) =>
  (
    await env.admin.query(
      `select enabled, lock_version from app.partner_portal_setting where tenant_id = $1`,
      [tenantId],
    )
  ).rows[0];

describe('TEST-SEC-001 partner portal switch: tenants never cross', () => {
  it('PPS-GET-PARTNER-PORTAL-SETTINGS: each owner reads only their own tenant’s setting', async () => {
    await env.admin.query(`update app.partner_portal_setting set enabled = false where tenant_id = $1`, [
      env.B.tenantId,
    ]);
    const a = await request(env.appAs(env.A, codes)).get('/v1/partner-portal/settings');
    const b = await request(env.appAs(env.B, codes)).get('/v1/partner-portal/settings');
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.enabled).toBe(true);
    expect(b.body.enabled).toBe(false);
  });

  it('PPS-PUT-PARTNER-PORTAL-SETTINGS: tenant B’s change touches tenant B’s row and leaves tenant A’s portal as it was', async () => {
    const before = await row(env.A.tenantId);
    const res = await request(env.appAs(env.B, codes))
      .put('/v1/partner-portal/settings')
      .set('If-Match', '"0"')
      .send({ enabled: true, sections: SECTIONS });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await row(env.B.tenantId)).toMatchObject({ enabled: true, lock_version: 1 });
    expect(await row(env.A.tenantId)).toEqual(before);
    // A tenant id in the body or the query is ignored: the body schema is strict, and a path has no tenant.
    const smuggled = await request(env.appAs(env.B, codes))
      .put(`/v1/partner-portal/settings?tenantId=${env.A.tenantId}`)
      .set('If-Match', '"1"')
      .send({ enabled: false, sections: SECTIONS, tenantId: env.A.tenantId });
    expect(smuggled.status).toBe(422);
    expect(await row(env.A.tenantId)).toEqual(before);
  });

  it('TEST-PPS-ISO a portal login of tenant A is not let in by tenant B’s switch', async () => {
    // The gate reads the caller's own tenant: tenant B's setting never reaches tenant A's partner. Tenant A's partner is checked by id only
    // in tenant A's transaction, so with tenant A's portal on and tenant B's off, a call as tenant A goes through the switch.
    await env.admin.query(`update app.partner_portal_setting set enabled = false where tenant_id = $1`, [
      env.B.tenantId,
    ]);
    const eligibility = await request(env.appAs(env.A, [])).get('/portal/v1/eligibility');
    expect(eligibility.status).toBe(200);
    const closed = await request(env.appAs(env.B, [])).get('/portal/v1/eligibility');
    expect(closed.status).toBe(403);
    expect(closed.body.error.code).toBe('MODULE_NOT_ENABLED');
  });
});
