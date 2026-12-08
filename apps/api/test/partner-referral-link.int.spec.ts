// A partner's own referral link through the API against a real database (task F-09; TEST-PRL): the portal makes it once, the same partner always
// gets the same link, a customer's enquiry through it is attributed to the partner, and it closes when the DSA owner switches the section off or
// the partner stops being active. Synthetic data only.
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
const OWNER = 'usr_prl_owner';
const P1 = { connector: 'con_prl_1', user: 'usr_prl_p1' };
const P2 = { connector: 'con_prl_2', user: 'usr_prl_p2' };
const STAFF = 'usr_prl_staff';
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

const as = (id: string, codes: PermissionCode[] = []) =>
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
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
const link = (user: string) => request(as(user)).get('/portal/v1/referral-link');
const tokenOf = (path: string) => path.split('/').pop()!;
let n = 0;
const enquire = (token: string, over: Record<string, unknown> = {}) =>
  request(as(STAFF))
    .post(`/public/v1/apply/${token}`)
    .send({
      fullName: 'Synthetic Customer',
      mobile: `+9198765${String(80000 + ++n).padStart(5, '0')}`,
      productCategory: 'PL',
      consentGiven: true,
      ...over,
    });

async function setSections(enabled: boolean, sections: Partial<typeof ALL_ON>): Promise<void> {
  const cur = await request(as(OWNER, ['partner_portal.manage'])).get('/v1/partner-portal/settings');
  const res = await request(as(OWNER, ['partner_portal.manage']))
    .put('/v1/partner-portal/settings')
    .set('If-Match', `"${cur.body.lockVersion}"`)
    .send({ enabled, sections: { ...ALL_ON, ...sections } });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const h = (s: string) => crypto.createHash('sha256').update(s).digest();
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $3, 'sub-prl-own', 'owner@prl.example.com', 'Synthetic Owner', $4, 'iso', 'iso'),
            ($2, $3, 'sub-prl-stf', 'staff@prl.example.com', 'Synthetic Staff', $4, 'iso', 'iso')`,
    [OWNER, STAFF, a.tenantId, a.branchId],
  );
  for (const [i, p] of [P1, P2].entries()) {
    await q(
      `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                  encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                  created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', $3, 'Partner Person', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, 'ACTIVE', 'iso', 'iso')`,
      [
        p.connector,
        a.tenantId,
        `Synthetic Referral Partner ${i}`,
        `+91987650071${i}`,
        h(`m${i}`),
        `p${i}@prl.example.com`,
        h(`e${i}`),
        Buffer.from('synthetic'),
        h(`p${i}`),
        a.branchId,
        a.userIds[0],
      ],
    );
    await q(
      `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, user_type, primary_branch_id, connector_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'Portal Partner', 'CONNECTOR', $5, $6, 'iso', 'iso')`,
      [p.user, a.tenantId, `sub-prl-p${i}`, `portal${i}@prl.example.com`, a.branchId, p.connector],
    );
  }
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-PRL the partner’s referral link', () => {
  it('TEST-PRL-01 the portal makes the link once, the same partner always gets the same one, and only its hash is stored', async () => {
    const first = await link(P1.user);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ active: true, submissions: 0 });
    expect(first.body.path).toMatch(/^\/apply\/[A-Za-z0-9_-]{40,}$/);
    const again = await link(P1.user);
    expect(again.body.path).toBe(first.body.path);
    const rows = (await q(`select * from app.apply_link where connector_id = $1`, [P1.connector])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toBe(
      crypto.createHash('sha256').update(tokenOf(first.body.path)).digest('hex'),
    );
    expect(JSON.stringify(rows[0])).not.toContain(tokenOf(first.body.path));
    expect(rows[0].campaign).toBe('PARTNER_REFERRAL');
    expect(rows[0].branch_id).toBe(env.A.branchId);
  });

  it('TEST-PRL-02 two partners get different links', async () => {
    const a = await link(P1.user);
    const b = await link(P2.user);
    expect(b.body.path).not.toBe(a.body.path);
  });

  it('TEST-PRL-03 a customer’s enquiry through the link becomes a lead attributed to that partner, and counts on the link', async () => {
    const { body } = await link(P1.user);
    const res = await enquire(tokenOf(body.path));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const lead = (
      await q(`select connector_id, source from app.lead where tenant_id = $1 and connector_id = $2`, [
        env.A.tenantId,
        P1.connector,
      ])
    ).rows;
    expect(lead).toHaveLength(1);
    expect(lead[0].source).toBe('WEBSITE');
    expect((await link(P1.user)).body.submissions).toBe(1);
    // The other partner has none.
    expect(
      (await q(`select count(*)::int as n from app.lead where connector_id = $1`, [P2.connector])).rows[0].n,
    ).toBe(0);
  });

  it('TEST-PRL-04 the link is for partner logins: staff are refused', async () => {
    const res = await request(as(STAFF, ['lead.create', 'connector.manage'])).get('/portal/v1/referral-link');
    expect(res.status).toBe(403);
  });

  it('TEST-PRL-05 switching off “refer a customer” closes the portal route and the link for customers, with the same answer as an unknown link', async () => {
    const { body } = await link(P2.user);
    await setSections(true, { submitLeads: false });
    try {
      const portal = await link(P2.user);
      expect(portal.status).toBe(403);
      expect(portal.body.error.code).toBe('MODULE_NOT_ENABLED');
      const before = (
        await q(`select count(*)::int as n from app.lead where connector_id = $1`, [P2.connector])
      ).rows[0].n;
      const res = await enquire(tokenOf(body.path));
      expect(res.status).toBe(404);
      expect(
        (await q(`select count(*)::int as n from app.lead where connector_id = $1`, [P2.connector])).rows[0]
          .n,
      ).toBe(before);
    } finally {
      await setSections(true, {});
    }
    expect((await enquire(tokenOf(body.path))).status).toBe(201);
  });

  it('TEST-PRL-06 switching the whole portal off closes the link too', async () => {
    const { body } = await link(P2.user);
    await setSections(false, {});
    try {
      expect((await enquire(tokenOf(body.path))).status).toBe(404);
    } finally {
      await setSections(true, {});
    }
  });

  it('TEST-PRL-07 a partner who is no longer active takes no enquiries, and the customer is only told the link is not valid', async () => {
    const { body } = await link(P2.user);
    await q(`update app.connector set status = 'SUSPENDED' where id = $1`, [P2.connector]);
    try {
      const before = (
        await q(`select count(*)::int as n from app.lead where connector_id = $1`, [P2.connector])
      ).rows[0].n;
      const res = await enquire(tokenOf(body.path));
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toMatch(/connector|active/i);
      expect(
        (await q(`select count(*)::int as n from app.lead where connector_id = $1`, [P2.connector])).rows[0]
          .n,
      ).toBe(before);
    } finally {
      await q(`update app.connector set status = 'ACTIVE' where id = $1`, [P2.connector]);
    }
  });

  it('TEST-PRL-08 a link the DSA switched off stays off, and an expiring link is extended while active', async () => {
    const { body } = await link(P1.user);
    await q(`update app.apply_link set expires_at = now() + interval '5 days' where connector_id = $1`, [
      P1.connector,
    ]);
    await link(P1.user);
    const ext = (
      await q(
        `select expires_at > now() + interval '1 year' as long from app.apply_link where connector_id = $1`,
        [P1.connector],
      )
    ).rows[0];
    expect(ext.long).toBe(true);
    await q(`update app.apply_link set active = false where connector_id = $1`, [P1.connector]);
    try {
      expect((await link(P1.user)).body.active).toBe(false);
      expect((await enquire(tokenOf(body.path))).status).toBe(404);
    } finally {
      await q(`update app.apply_link set active = true where connector_id = $1`, [P1.connector]);
    }
  });
});
