// TEST-SEC-001 cases for partner self-onboarding (task F-09, migration 0172): PPS-POST-PARTNER-INVITES, PPS-GET-PARTNER-SIGNUPS,
// PPS-GET-PARTNER-SIGNUPS-BY-ID, PPS-POST-PARTNER-SIGNUPS-BY-ID-APPROVAL, PPS-GET-PUBLIC-PARTNER-SIGNUP and PPS-POST-PUBLIC-PARTNER-SIGNUPS.
// Tenant B holds every permission it could need and can neither see nor decide tenant A's sign-up, nor invite into tenant A's branch. A public
// sign-up lands in the tenant of its invite token and nowhere else.
import crypto from 'node:crypto';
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
const TOKEN_A = 'iso-partner-invite-token-tenant-a-0001';
const INVITE_A = 'pin_iso_a';
const SIGNUP_A = 'psu_iso_a';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

beforeAll(async () => {
  env = await startIsolationEnv();
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.partner_invite (id, tenant_id, token_hash, branch_id, relationship_owner_user_id, expires_at, created_by, updated_by)
     values ($1, $2, $3, $4, $5, now() + interval '3 days', 'iso', 'iso')`,
    [INVITE_A, env.A.tenantId, sha(TOKEN_A), env.A.branchId, env.A.userIds[0]],
  );
  await q(
    `insert into app.partner_invite (id, tenant_id, token_hash, branch_id, relationship_owner_user_id, expires_at, used_at, created_by, updated_by)
     values ('pin_iso_a_used', $1, $2, $3, $4, now() + interval '3 days', now(), 'iso', 'iso')`,
    [env.A.tenantId, sha('iso-used-token-a'), env.A.branchId, env.A.userIds[0]],
  );
  await q(
    `insert into app.partner_signup (id, tenant_id, invite_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email,
                                     email_hash, pan_ciphertext, pan_hash, pan_masked, address_line, pincode, account_masked, ifsc,
                                     agreement_version, agreement_accepted_at, updated_by)
     values ($1, $2, 'pin_iso_a_used', 'INDIVIDUAL', 'Synthetic Iso Partner', 'Iso Person', '+919876500821',
             decode('000000000000000000000000000000e1', 'hex'), 'iso@partner.example.com', decode('000000000000000000000000000000e2', 'hex'),
             decode('00', 'hex'), decode('000000000000000000000000000000e3', 'hex'), 'ISOAB****Z', '1 Synthetic Road, Pune', '411001',
             'XXXXXXXX9012', 'SYNT0000001', 'PARTNER-2026-12', now(), 'iso')`,
    [SIGNUP_A, env.A.tenantId],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const signupA = async () =>
  (
    await env.admin.query(`select status, lock_version, connector_id from app.partner_signup where id = $1`, [
      SIGNUP_A,
    ])
  ).rows[0];

describe('TEST-SEC-001 partner sign-up: tenants never cross', () => {
  it('PPS-POST-PARTNER-INVITES: tenant B cannot send an invite into tenant A’s branch or name tenant A’s person', async () => {
    const asB = (body: object) =>
      request(env.appAs(env.B, codes))
        .post('/v1/partner-invites')
        .set('Idempotency-Key', `iso-inv-${Math.random().toString(36).slice(2, 12)}`)
        .send(body);
    expect((await asB({ branchId: env.A.branchId })).status).toBeGreaterThanOrEqual(400);
    expect((await asB({ relationshipOwnerUserId: env.A.userIds[0] })).status).toBeGreaterThanOrEqual(400);
    const mine = await asB({});
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    const rows = await env.admin.query(`select tenant_id from app.partner_invite where id = $1`, [
      mine.body.id,
    ]);
    expect(rows.rows[0].tenant_id).toBe(env.B.tenantId);
  });

  it('PPS-GET-PARTNER-SIGNUPS: tenant B does not see tenant A’s sign-up in its queue', async () => {
    const res = await request(env.appAs(env.B, codes)).get('/v1/partner-signups');
    expect(res.status).toBe(200);
    expect(res.body.data.map((s: { id: string }) => s.id)).not.toContain(SIGNUP_A);
    const own = await request(env.appAs(env.A, codes)).get('/v1/partner-signups');
    expect(own.body.data.map((s: { id: string }) => s.id)).toContain(SIGNUP_A);
  });

  it('PPS-GET-PARTNER-SIGNUPS-BY-ID: tenant B finds tenant A’s sign-up unknown', async () => {
    const res = await request(env.appAs(env.B, codes)).get(`/v1/partner-signups/${SIGNUP_A}`);
    expect(res.status).toBe(404);
  });

  it('PPS-POST-PARTNER-SIGNUPS-BY-ID-APPROVAL: tenant B can neither approve nor reject tenant A’s sign-up', async () => {
    for (const [n, body] of [
      [1, { decision: 'APPROVE' }],
      [2, { decision: 'REJECT', reason: 'Synthetic reason' }],
    ] as const) {
      const res = await request(env.appAs(env.B, codes))
        .post(`/v1/partner-signups/${SIGNUP_A}/approval`)
        .set('Idempotency-Key', `iso-psu-b-000${n}`)
        .set('If-Match', '"0"')
        .send(body);
      expect(res.status).toBe(404);
    }
    expect(await signupA()).toEqual({ status: 'PENDING', lock_version: 0, connector_id: null });
    const conns = await env.admin.query(`select count(*)::int as n from app.connector where tenant_id = $1`, [
      env.B.tenantId,
    ]);
    expect(conns.rows[0].n).toBe(0);
  });

  it('PPS-GET-PUBLIC-PARTNER-SIGNUP: a token names its own tenant’s DSA only', async () => {
    const res = await request(env.appAs(env.B, [])).get(`/public/v1/partner-signups/${TOKEN_A}`);
    expect(res.status).toBe(200);
    const tenantA = (
      await env.admin.query(`select legal_name from app.tenant where id = $1`, [env.A.tenantId])
    ).rows[0];
    expect(res.body.organisationName).toBe(tenantA.legal_name);
  });

  it('PPS-POST-PUBLIC-PARTNER-SIGNUPS: a sign-up with tenant A’s token lands in tenant A, whoever sends it', async () => {
    const res = await request(env.appAs(env.B, [])).post('/public/v1/partner-signups').send({
      token: TOKEN_A,
      connectorType: 'INDIVIDUAL',
      legalName: 'Synthetic Public Partner',
      contactPerson: 'Public Person',
      mobileE164: '+919876500822',
      email: 'public@partner.example.com',
      pan: 'PUBAB1234Z',
      addressLine: '2 Synthetic Road, Pune',
      pincode: '411001',
      accountNumber: '123456789012',
      ifsc: 'SYNT0000001',
      agreementAccepted: true,
      agreementVersion: 'PARTNER-2026-12',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const rows = await env.admin.query(`select tenant_id from app.partner_signup where invite_id = $1`, [
      INVITE_A,
    ]);
    expect(rows.rows).toEqual([{ tenant_id: env.A.tenantId }]);
    const inB = await env.admin.query(
      `select count(*)::int as n from app.partner_signup where tenant_id = $1`,
      [env.B.tenantId],
    );
    expect(inB.rows[0].n).toBe(0);
  });
});

describe('TEST-SEC-001 partner referral link: tenants never cross', () => {
  it('PPS-GET-PORTAL-REFERRAL-LINK: a partner login of tenant B gets a link in tenant B and never reaches tenant A’s branch', async () => {
    const q = (text: string, values: unknown[]) => env.admin.query(text, values);
    const h = (s: string) => crypto.createHash('sha256').update(s).digest();
    await q(
      `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                  encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status, created_by, updated_by)
       values ('con_iso_b', $1, 'INDIVIDUAL', 'Synthetic Iso Partner B', 'B Person', '+919876500831', $2, 'b@partner.example.com', $3, $4, $5,
               'XXXXX1234X', $6, $7, 'ACTIVE', 'iso', 'iso')`,
      [env.B.tenantId, h('bm'), h('be'), Buffer.from('synthetic'), h('bp'), env.B.branchId, env.B.userIds[0]],
    );
    await q(
      `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, user_type, primary_branch_id, connector_id, created_by, updated_by)
       values ('usr_iso_b_partner', $1, 'sub-iso-b-partner', 'portal@b.example.com', 'Portal Partner B', 'CONNECTOR', $2, 'con_iso_b', 'iso', 'iso')`,
      [env.B.tenantId, env.B.branchId],
    );
    const as = (id: string) => env.appAs({ ...env.B, userIds: [id, ...env.B.userIds] }, [], 0);
    const res = await request(as('usr_iso_b_partner')).get('/portal/v1/referral-link');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = await env.admin.query(
      `select tenant_id, branch_id from app.apply_link where connector_id = 'con_iso_b'`,
    );
    expect(rows.rows).toEqual([{ tenant_id: env.B.tenantId, branch_id: env.B.branchId }]);
    const inA = await env.admin.query(
      `select count(*)::int as n from app.apply_link where connector_id = 'con_iso_b' and tenant_id = $1`,
      [env.A.tenantId],
    );
    expect(inA.rows[0].n).toBe(0);
  });

  it('PPS-GET-PORTAL-SECTIONS: each tenant sees only its own sections', async () => {
    await env.admin.query(
      `update app.partner_portal_setting set sections = jsonb_set(sections, '{earnings}', 'false') where tenant_id = $1`,
      [env.B.tenantId],
    );
    const asA = await request(env.appAs(env.A, [], 0)).get('/portal/v1/sections');
    const asB = await request(env.appAs(env.B, [], 0)).get('/portal/v1/sections');
    expect(asA.status).toBe(200);
    expect(asA.body.sections.earnings).toBe(true);
    expect(asB.body.sections.earnings).toBe(false);
  });
});
