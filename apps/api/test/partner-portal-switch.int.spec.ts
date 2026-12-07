// The DSA owner's partner portal switch through the API against a real database (task F-09, migration 0172; TEST-PPS). The owner switches the
// portal and its sections, every /portal/v1 route obeys it on the next request, the platform's MOD-CPT entitlement still wins, and nothing
// internal stops. Synthetic data only.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const CONNECTOR = 'con_pps_1';
const PARTNER = 'usr_pps_partner';
const OWNER = 'usr_pps_owner';
const MANAGER = 'usr_pps_mgr';
const ALL_ON = {
  submitLeads: true,
  trackCases: true,
  earnings: true,
  rateCard: true,
  disputes: true,
  payoutRequests: true,
  documentUpload: true,
  selfSignUp: false,
};

const as = (id: string, codes: PermissionCode[]) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: codes.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
      }),
    ),
  });
const owner = () => as(OWNER, ['partner_portal.manage', 'partner_signup.approve']);
const manager = () => as(MANAGER, ['connector.manage', 'connector.read']);
const partner = () => as(PARTNER, []);
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

const settings = () => request(owner()).get('/v1/partner-portal/settings');
const put = (version: number, body: object) =>
  request(owner()).put('/v1/partner-portal/settings').set('If-Match', `"${version}"`).send(body);
/** Puts a setting and returns the version it now has. */
async function setTo(enabled: boolean, sections: Partial<typeof ALL_ON>): Promise<number> {
  const current = await settings();
  const res = await put(current.body.lockVersion, { enabled, sections: { ...ALL_ON, ...sections } });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.lockVersion;
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const h = (s: string) => crypto.createHash('sha256').update(s).digest();
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $3, 'sub-pps-own', 'owner@pps.example.com', 'Synthetic Owner', $4, 'iso', 'iso'),
            ($2, $3, 'sub-pps-mgr', 'mgr@pps.example.com', 'Synthetic Manager', $4, 'iso', 'iso')`,
    [OWNER, MANAGER, a.tenantId, a.branchId],
  );
  await q(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Switch Partner', 'Partner Person', '+919876500611', $3, 'p@pps.example.com', $4,
             $5, $6, 'XXXXX1234X', $7, $8, 'ACTIVE', 'iso', 'iso')`,
    [CONNECTOR, a.tenantId, h('m'), h('e'), Buffer.from('synthetic'), h('p'), a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, user_type, primary_branch_id, connector_id,
                               created_by, updated_by)
     values ($1, $2, 'sub-pps-partner', 'portal@pps.example.com', 'Portal Partner', 'CONNECTOR', $3, $4, 'iso', 'iso')`,
    [PARTNER, a.tenantId, a.branchId, CONNECTOR],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-PPS the owner’s settings', () => {
  it('TEST-PPS-01 the owner reads the setting, with the partners it affects and the platform’s own switch', async () => {
    const res = await settings();
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(`"${res.body.lockVersion}"`);
    expect(res.body).toMatchObject({
      enabled: true,
      platformEnabled: true,
      activePartners: 1,
      portalLogins: 1,
    });
    expect(res.body.sections.submitLeads).toBe(true);
  });

  it('TEST-PPS-02 only the DSA owner changes it: a connector manager may read it and no more, anyone else is refused', async () => {
    expect((await request(manager()).get('/v1/partner-portal/settings')).status).toBe(200);
    const v = (await settings()).body.lockVersion;
    const change = await request(manager())
      .put('/v1/partner-portal/settings')
      .set('If-Match', `"${v}"`)
      .send({ enabled: false, sections: ALL_ON });
    expect(change.status).toBe(403);
    expect((await request(as(MANAGER, ['lead.read'])).get('/v1/partner-portal/settings')).status).toBe(403);
    expect((await settings()).body.enabled).toBe(true);
  });

  it('TEST-PPS-03 a change needs the current version, and a stale one is refused', async () => {
    const v = (await settings()).body.lockVersion;
    const stale = await put(v + 5, { enabled: true, sections: ALL_ON });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const none = await request(owner())
      .put('/v1/partner-portal/settings')
      .send({ enabled: true, sections: ALL_ON });
    expect(none.status).toBeGreaterThanOrEqual(400);
    const ok = await put(v, { enabled: true, sections: ALL_ON });
    expect(ok.status).toBe(200);
    expect(ok.body.lockVersion).toBe(v + 1);
  });

  it('TEST-PPS-04 the whole setting is required and only booleans are accepted', async () => {
    const v = (await settings()).body.lockVersion;
    const { selfSignUp: _drop, ...partial } = ALL_ON;
    expect((await put(v, { enabled: true, sections: partial })).status).toBe(422);
    expect((await put(v, { enabled: true, sections: { ...ALL_ON, extra: true } })).status).toBe(422);
    expect((await put(v, { enabled: true, sections: { ...ALL_ON, earnings: 'yes' } })).status).toBe(422);
    expect((await put(v, { enabled: 'on', sections: ALL_ON })).status).toBe(422);
  });

  it('TEST-PPS-05 the database refuses a section that is not a boolean', async () => {
    await expect(
      q(
        `update app.partner_portal_setting set sections = '{"earnings": "yes"}'::jsonb where tenant_id = $1`,
        [env.A.tenantId],
      ),
    ).rejects.toThrow(/partner_portal_setting_sections_check/);
  });

  it('TEST-PPS-06 a change is audited with what it was and what it became', async () => {
    await setTo(true, { earnings: false });
    const audit = await q(
      `select before, after from app.audit_event where action = 'partner_portal.settings_updated' and tenant_id = $1 order by seq desc limit 1`,
      [env.A.tenantId],
    );
    expect(audit.rows[0].after.sections.earnings).toBe(false);
    expect(audit.rows[0].before.sections.earnings).toBe(true);
    await setTo(true, {});
  });
});

describe('TEST-PPS the portal obeys the switch', () => {
  const ROUTES: Array<{ method: 'get' | 'post'; path: string; body?: object }> = [
    { method: 'get', path: '/portal/v1/eligibility' },
    { method: 'get', path: '/portal/v1/sections' },
    { method: 'get', path: '/portal/v1/referrals' },
    { method: 'post', path: '/portal/v1/referrals', body: {} },
    { method: 'post', path: '/portal/v1/referrals/consent-otp', body: {} },
    { method: 'get', path: '/portal/v1/statements' },
    { method: 'get', path: '/portal/v1/rate-card' },
    { method: 'get', path: '/portal/v1/disputes' },
    { method: 'post', path: '/portal/v1/disputes', body: {} },
    { method: 'post', path: '/portal/v1/payout-requests', body: {} },
  ];
  const call = (r: (typeof ROUTES)[number]) => {
    const t = request(partner());
    return r.method === 'get'
      ? t.get(r.path)
      : t
          .post(r.path)
          .set('Idempotency-Key', 'pps-key-000001')
          .send(r.body ?? {});
  };

  it('TEST-PPS-07 with the portal on, the eligibility answer lists the sections that are on', async () => {
    await setTo(true, { rateCard: false });
    const res = await request(partner()).get('/portal/v1/sections');
    expect(res.status).toBe(200);
    expect(res.body.sections).toMatchObject({ earnings: true, rateCard: false, selfSignUp: false });
    // The eligibility answer is unchanged by the switch.
    const eligibility = await request(partner()).get('/portal/v1/eligibility');
    expect(eligibility.body).toEqual({ state: 'ELIGIBLE', message: null });
    await setTo(true, {});
  });

  it('TEST-PPS-08 with the portal off, every portal route answers 403 MODULE_NOT_ENABLED with the message a partner reads', async () => {
    await setTo(false, {});
    for (const r of ROUTES) {
      const res = await call(r);
      expect(res.status, `${r.method} ${r.path}`).toBe(403);
      expect(res.body.error.code, r.path).toBe('MODULE_NOT_ENABLED');
      expect(res.body.error.details[0].issue, r.path).toBe('PARTNER_PORTAL_OFF');
      expect(res.body.error.message).toMatch(/switched off the partner portal/);
    }
  });

  it('TEST-PPS-09 with the portal off nothing internal stops: staff still read the connector and its records', async () => {
    const list = await request(manager()).get('/v1/connectors');
    expect(list.status).toBe(200);
    expect(list.body.items.map((c: { id: string }) => c.id)).toContain(CONNECTOR);
    const one = await request(manager()).get(`/v1/connectors/${CONNECTOR}`);
    expect(one.status).toBe(200);
    // The partner's login and the connector are untouched by the switch.
    const rows = await q(`select status from app.connector where id = $1`, [CONNECTOR]);
    expect(rows.rows[0].status).toBe('ACTIVE');
    const login = await q(`select status from app.app_user where id = $1`, [PARTNER]);
    expect(login.rows[0].status).toBe('ACTIVE');
  });

  it('TEST-PPS-10 switching on again opens the portal at the partner’s next request', async () => {
    await setTo(true, {});
    expect((await request(partner()).get('/portal/v1/referrals')).status).toBe(200);
  });

  it('TEST-PPS-11 with one section off only that section’s routes answer 403', async () => {
    await setTo(true, { earnings: false });
    const statements = await request(partner()).get('/portal/v1/statements');
    expect(statements.status).toBe(403);
    expect(statements.body.error.details[0]).toMatchObject({
      issue: 'PARTNER_SECTION_OFF',
      meta: { section: 'earnings' },
    });
    expect((await request(partner()).get('/portal/v1/referrals')).status).toBe(200);
    expect((await request(partner()).get('/portal/v1/rate-card')).status).toBe(200);
    expect((await request(partner()).get('/portal/v1/eligibility')).status).toBe(200);
    await setTo(true, {});
  });

  it('TEST-PPS-12 each section switches its own routes and no other', async () => {
    const MAP: Array<[keyof typeof ALL_ON, (typeof ROUTES)[number]]> = [
      ['submitLeads', { method: 'post', path: '/portal/v1/referrals/consent-otp', body: {} }],
      ['trackCases', { method: 'get', path: '/portal/v1/referrals' }],
      ['earnings', { method: 'get', path: '/portal/v1/statements' }],
      ['rateCard', { method: 'get', path: '/portal/v1/rate-card' }],
      ['disputes', { method: 'get', path: '/portal/v1/disputes' }],
      ['payoutRequests', { method: 'post', path: '/portal/v1/payout-requests', body: {} }],
    ];
    for (const [section, route] of MAP) {
      await setTo(true, { [section]: false });
      const off = await call(route);
      expect(off.status, `${section} off`).toBe(403);
      expect(off.body.error.details[0].meta.section, section).toBe(section);
      // Every other section's route is not refused by the switch (it may fail on its own rules, but not with a switch refusal).
      for (const [other, otherRoute] of MAP.filter(([s]) => s !== section)) {
        const res = await call(otherRoute);
        const switchRefusal = res.status === 403 && res.body.error?.code === 'MODULE_NOT_ENABLED';
        expect(switchRefusal, `${other} while ${section} is off`).toBe(false);
      }
    }
    await setTo(true, {});
  });

  it('TEST-PPS-13 a tenant with no setting row has the portal off, and the first save creates the row', async () => {
    await q(`delete from app.partner_portal_setting where tenant_id = $1`, [env.A.tenantId]);
    const read = await settings();
    expect(read.body).toMatchObject({ enabled: false, lockVersion: 0 });
    expect(Object.values(read.body.sections).every((v) => v === false)).toBe(true);
    expect((await request(partner()).get('/portal/v1/referrals')).status).toBe(403);
    const first = await put(0, { enabled: true, sections: ALL_ON });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ enabled: true, lockVersion: 1 });
    expect((await request(partner()).get('/portal/v1/referrals')).status).toBe(200);
  });

  it('TEST-PPS-14 the platform’s MOD-CPT switch wins: the owner cannot switch the portal on, and an open portal closes', async () => {
    await setTo(true, {});
    await q(
      `update app.tenant set entitlements = entitlements || '{"MOD-CPT": false}'::jsonb where id = $1`,
      [env.A.tenantId],
    );
    const read = await settings();
    expect(read.body.platformEnabled).toBe(false);
    // The portal row still says on, and the partner is refused all the same.
    const refused = await request(partner()).get('/portal/v1/referrals');
    expect(refused.status).toBe(403);
    expect(refused.body.error.details[0].meta.module).toBe('MOD-CPT');
    // The owner cannot override it: switching on is refused, switching off is allowed.
    const on = await put(read.body.lockVersion, { enabled: true, sections: ALL_ON });
    expect(on.status).toBe(403);
    expect(on.body.error.code).toBe('MODULE_NOT_ENABLED');
    const off = await put(read.body.lockVersion, { enabled: false, sections: ALL_ON });
    expect(off.status).toBe(200);
    await q(`update app.tenant set entitlements = entitlements - 'MOD-CPT' where id = $1`, [env.A.tenantId]);
    await setTo(true, {});
    expect((await request(partner()).get('/portal/v1/referrals')).status).toBe(200);
  });
});
