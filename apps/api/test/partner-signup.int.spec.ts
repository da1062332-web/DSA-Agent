// Partner self-onboarding through the API against a real database (task F-09, migration 0172; TEST-PSU): an invite link that is single use and
// expires, the public sign-up (PAN encrypted, bank account kept only as its last four digits, no one-time code), and the owner's approval,
// which creates the connector and its portal login in one transaction. Synthetic data only.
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
const OWNER = 'usr_psu_owner';
const SENDER = 'usr_psu_sender';
const ALL_ON = {
  submitLeads: true,
  trackCases: true,
  earnings: true,
  rateCard: true,
  disputes: true,
  payoutRequests: true,
  documentUpload: true,
  selfSignUp: true,
};
const ACCOUNT = '123456789012';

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
const approverOnly = () => as(OWNER, ['partner_signup.approve']);
const sender = () => as(SENDER, ['connector.manage', 'connector.read']);
const publicApp = () => as(SENDER, []);
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

let seq = 0;
const key = () => `psu-key-${Date.now()}-${++seq}`;
const tokenOf = (url: string) => url.split('/').pop()!;

async function newInvite(body: object = {}): Promise<{ id: string; token: string }> {
  const res = await request(sender()).post('/v1/partner-invites').set('Idempotency-Key', key()).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.id, token: tokenOf(res.body.url) };
}

/** A valid sign-up with a PAN and mobile of its own, so no two tests collide. */
function form(token: string, over: Record<string, unknown> = {}) {
  const n = ++seq;
  return {
    token,
    connectorType: 'INDIVIDUAL',
    legalName: `Synthetic Partner ${n}`,
    contactPerson: 'Synthetic Person',
    mobileE164: `+9198765${String(70000 + n).padStart(5, '0')}`,
    email: `partner${n}@psu.example.com`,
    pan: `PSUAB${String(1000 + n)}Z`,
    addressLine: '12 Synthetic Street, Pune',
    pincode: '411001',
    accountNumber: ACCOUNT,
    ifsc: 'SYNT0000001',
    agreementAccepted: true,
    agreementVersion: 'PARTNER-2026-12',
    ...over,
  };
}
const submit = (body: object) => request(publicApp()).post('/public/v1/partner-signups').send(body);
async function pendingSignup(over: Record<string, unknown> = {}): Promise<{ id: string; pan: string }> {
  const { token } = await newInvite();
  const body = form(token, over);
  const res = await submit(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const row = (
    await q(`select id from app.partner_signup where tenant_id = $1 order by created_at desc limit 1`, [
      env.A.tenantId,
    ])
  ).rows[0];
  return { id: row.id as string, pan: body.pan as string };
}
const version = async (id: string) =>
  (await request(owner()).get(`/v1/partner-signups/${id}`)).body.version as number;
const decide = (id: string, v: number, body: object, app = owner()) =>
  request(app)
    .post(`/v1/partner-signups/${id}/approval`)
    .set('If-Match', `"${v}"`)
    .set('Idempotency-Key', key())
    .send(body);

async function setSignUp(on: boolean): Promise<void> {
  const cur = await request(owner()).get('/v1/partner-portal/settings');
  const res = await request(owner())
    .put('/v1/partner-portal/settings')
    .set('If-Match', `"${cur.body.lockVersion}"`)
    .send({ enabled: true, sections: { ...ALL_ON, selfSignUp: on } });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $3, 'sub-psu-own', 'owner@psu.example.com', 'Synthetic Owner', $4, 'iso', 'iso'),
            ($2, $3, 'sub-psu-snd', 'sender@psu.example.com', 'Synthetic Sender', $4, 'iso', 'iso')`,
    [OWNER, SENDER, a.tenantId, a.branchId],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-PSU the invite', () => {
  it('TEST-PSU-01 an invite returns its link once, and only the hash of the token is stored', async () => {
    const { id, token } = await newInvite({ inviteeHint: 'CA Synthetic' });
    expect(token.length).toBeGreaterThanOrEqual(20);
    const row = (
      await q(`select token_hash, invitee_hint, used_at from app.partner_invite where id = $1`, [id])
    ).rows[0];
    expect(row.token_hash).toBe(crypto.createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.used_at).toBeNull();
  });

  it('TEST-PSU-02 sending an invite needs connector.manage; the owner’s approval permission alone is not enough', async () => {
    const res = await request(approverOnly())
      .post('/v1/partner-invites')
      .set('Idempotency-Key', key())
      .send({});
    expect(res.status).toBe(403);
  });

  it('TEST-PSU-03 an invite is refused with MODULE_NOT_ENABLED while self sign-up is switched off', async () => {
    await setSignUp(false);
    try {
      const res = await request(sender()).post('/v1/partner-invites').set('Idempotency-Key', key()).send({});
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('MODULE_NOT_ENABLED');
    } finally {
      await setSignUp(true);
    }
  });

  it('TEST-PSU-04 the same Idempotency-Key does not mint a second invite', async () => {
    const k = key();
    const a = await request(sender()).post('/v1/partner-invites').set('Idempotency-Key', k).send({});
    const b = await request(sender()).post('/v1/partner-invites').set('Idempotency-Key', k).send({});
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
  });
});

describe('TEST-PSU the public sign-up', () => {
  it('TEST-PSU-10 an open link names the DSA and the agreement; an unknown link is 404', async () => {
    const { token } = await newInvite();
    const ok = await request(publicApp()).get(`/public/v1/partner-signups/${token}`);
    expect(ok.status).toBe(200);
    expect(ok.body.agreementVersion).toBe('PARTNER-2026-12');
    expect(typeof ok.body.organisationName).toBe('string');
    expect(
      (await request(publicApp()).get('/public/v1/partner-signups/not-a-real-token-at-all-0000')).status,
    ).toBe(404);
  });

  it('TEST-PSU-11 a sign-up is stored with the PAN encrypted and the account only as its last four digits', async () => {
    const { token } = await newInvite();
    const body = form(token);
    const res = await submit(body);
    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(['reference', 'status']);
    const row = (await q(`select * from app.partner_signup order by created_at desc limit 1`)).rows[0];
    expect(row.status).toBe('PENDING');
    expect(row.pan_masked).toBe(`${(body.pan as string).slice(0, 5)}****Z`);
    expect(row.account_masked).toBe('XXXXXXXX9012');
    // Neither the PAN nor the account number appears anywhere in the stored row, in clear.
    const stored = JSON.stringify(row);
    expect(stored).not.toContain(body.pan as string);
    expect(stored).not.toContain(ACCOUNT);
    expect(Buffer.from(row.pan_ciphertext).toString('utf8')).not.toContain(body.pan as string);
  });

  it('TEST-PSU-12 a link works once: a second sign-up with the same token is 404, and two at once make exactly one', async () => {
    const { token } = await newInvite();
    expect((await submit(form(token))).status).toBe(201);
    expect((await submit(form(token))).status).toBe(404);
    const again = await newInvite();
    const both = await Promise.all([submit(form(again.token)), submit(form(again.token))]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 404]);
    const rows = await q(`select count(*)::int as n from app.partner_signup where invite_id = $1`, [
      again.id,
    ]);
    expect(rows.rows[0].n).toBe(1);
  });

  it('TEST-PSU-13 an expired link is 404 and takes no sign-up', async () => {
    const { id, token } = await newInvite();
    await q(`update app.partner_invite set expires_at = now() - interval '1 minute' where id = $1`, [id]);
    expect((await submit(form(token))).status).toBe(404);
    expect((await request(publicApp()).get(`/public/v1/partner-signups/${token}`)).status).toBe(404);
  });

  it('TEST-PSU-14 a filled honeypot is answered like a real sign-up and stores nothing', async () => {
    const { id, token } = await newInvite();
    const res = await submit(form(token, { website: 'http://spam.example.com' }));
    expect(res.status).toBe(202);
    expect(
      (await q(`select used_at from app.partner_invite where id = $1`, [id])).rows[0].used_at,
    ).toBeNull();
  });

  it('TEST-PSU-15 switching self sign-up off closes an invite already sent, without using it up', async () => {
    const { id, token } = await newInvite();
    await setSignUp(false);
    try {
      const res = await submit(form(token));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('MODULE_NOT_ENABLED');
    } finally {
      await setSignUp(true);
    }
    expect(
      (await q(`select used_at from app.partner_invite where id = $1`, [id])).rows[0].used_at,
    ).toBeNull();
    expect((await submit(form(token))).status).toBe(201);
  });

  it('TEST-PSU-16 the form refuses a missing agreement, a PAN written in a free-text field and a malformed IFSC', async () => {
    const { token } = await newInvite();
    expect((await submit(form(token, { agreementAccepted: false }))).status).toBe(422);
    expect((await submit(form(token, { addressLine: 'Near ABCDE1234F office, Pune' }))).status).toBe(422);
    expect((await submit(form(token, { ifsc: 'BAD' }))).status).toBe(422);
    // None of those used the link up.
    expect((await submit(form(token))).status).toBe(201);
  });
});

describe('TEST-PSU the approval queue', () => {
  it('TEST-PSU-20 the list masks mobile and e-mail, the detail shows them for the callback, and neither returns the PAN or account', async () => {
    const { id, pan } = await pendingSignup();
    const list = await request(owner()).get('/v1/partner-signups?status=PENDING');
    expect(list.status).toBe(200);
    const item = list.body.data.find((s: { id: string }) => s.id === id);
    expect(item.mobile).toMatch(/\*/);
    expect(item.email).toMatch(/\*\*\*@/);
    const detail = await request(owner()).get(`/v1/partner-signups/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.headers.etag).toBe(`"${detail.body.version}"`);
    expect(detail.body.mobile).not.toMatch(/\*/);
    for (const body of [JSON.stringify(list.body), JSON.stringify(detail.body)]) {
      expect(body).not.toContain(pan);
      expect(body).not.toContain(ACCOUNT);
      expect(body).not.toContain('pan_ciphertext');
    }
    expect(detail.body.panMasked).toBe(`${pan.slice(0, 5)}****Z`);
    expect(detail.body.accountMasked).toBe('XXXXXXXX9012');
  });

  it('TEST-PSU-21 approving creates the connector as a DRAFT with the same PAN, and its portal login, and says so on the sign-up', async () => {
    const { id, pan } = await pendingSignup();
    const res = await decide(id, await version(id), { decision: 'APPROVE' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('APPROVED');
    const conn = (await q(`select * from app.connector where id = $1`, [res.body.connectorId])).rows[0];
    expect(conn.status).toBe('DRAFT');
    expect(conn.pan_masked).toBe(`${pan.slice(0, 5)}****Z`);
    expect(conn.primary_branch_id).toBe(env.A.branchId);
    const login = (await q(`select user_type, status from app.app_user where connector_id = $1`, [conn.id]))
      .rows;
    expect(login).toEqual([{ user_type: 'CONNECTOR', status: 'INVITED' }]);
    const audits = (
      await q(`select action from app.audit_event where entity_id = $1 order by seq`, [id])
    ).rows.map((r) => r.action);
    expect(audits).toContain('partner_signup.approved');
    // Deciding twice is refused, and the sign-up is not decided again.
    const twice = await decide(id, res.body.version, { decision: 'APPROVE' });
    expect(twice.status).toBe(409);
  });

  it('TEST-PSU-22 a stale version is refused with VERSION_CONFLICT and nothing is created', async () => {
    const { id } = await pendingSignup();
    const before = (await q(`select count(*)::int as n from app.connector`)).rows[0].n;
    const res = await decide(id, 99, { decision: 'APPROVE' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VERSION_CONFLICT');
    expect((await q(`select count(*)::int as n from app.connector`)).rows[0].n).toBe(before);
  });

  it('TEST-PSU-23 a rejection needs a reason, creates no connector, and records who and why', async () => {
    const { id } = await pendingSignup();
    const v = await version(id);
    expect((await decide(id, v, { decision: 'REJECT' })).status).toBe(422);
    const before = (await q(`select count(*)::int as n from app.connector`)).rows[0].n;
    const res = await decide(id, v, {
      decision: 'REJECT',
      reason: 'Could not reach the partner on the number given',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: 'REJECTED', connectorId: null });
    expect(res.body.decisionReason).toMatch(/Could not reach/);
    expect((await q(`select count(*)::int as n from app.connector`)).rows[0].n).toBe(before);
  });

  it('TEST-PSU-24 only partner_signup.approve decides: a connector manager reads the queue and cannot approve', async () => {
    const { id } = await pendingSignup();
    expect((await request(sender()).get('/v1/partner-signups')).status).toBe(200);
    const res = await decide(id, await version(id), { decision: 'APPROVE' }, sender());
    expect(res.status).toBe(403);
    expect((await request(as(SENDER, ['lead.read'])).get('/v1/partner-signups')).status).toBe(403);
  });

  it('TEST-PSU-25 a PAN that is already a partner makes the approval fail whole: no connector, no login, still PENDING', async () => {
    const first = await pendingSignup();
    const second = await pendingSignup({ pan: first.pan, legalName: 'Synthetic Duplicate' });
    expect((await decide(first.id, await version(first.id), { decision: 'APPROVE' })).status).toBe(200);
    const logins = (await q(`select count(*)::int as n from app.app_user where user_type = 'CONNECTOR'`))
      .rows[0].n;
    const res = await decide(second.id, await version(second.id), { decision: 'APPROVE' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(
      (await q(`select status, connector_id from app.partner_signup where id = $1`, [second.id])).rows[0],
    ).toEqual({
      status: 'PENDING',
      connector_id: null,
    });
    expect(
      (await q(`select count(*)::int as n from app.app_user where user_type = 'CONNECTOR'`)).rows[0].n,
    ).toBe(logins);
  });
});
