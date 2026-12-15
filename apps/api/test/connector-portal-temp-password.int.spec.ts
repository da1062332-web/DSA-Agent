// Temporary passwords for a connector's portal login (owner decision 2026-12-15, extending the 2026-12-10 one for staff): with
// ACCOUNT_PROVISIONING=TEMP_PASSWORD the login is invited with a random one-time password, shown once in the answer, never stored or
// audited, and a "resend" gives a new one. A login that has signed in cannot be given one. Fake account provider; synthetic data only.
import crypto, { randomUUID } from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTemporaryPassword, type AccountProvisionerPort } from '../src/accounts/port';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const CON = 'con_tpw_a';
const GRANTS: PermissionCode[] = ['connector.manage', 'connector.read', 'connector.portal_user_manage'];
const sha = (s: string) => crypto.createHash('sha256').update(s).digest();
const PASSWORD_SHAPE = /^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/;
let seq = 0;

function fakeProvisioner() {
  const created: { email: string; subject: string; password: string }[] = [];
  const reset: { subject: string; password: string }[] = [];
  const port: AccountProvisionerPort = {
    async createWithTemporaryPassword({ email }) {
      const subject = randomUUID();
      const temporaryPassword = generateTemporaryPassword();
      created.push({ email, subject, password: temporaryPassword });
      return { subject, temporaryPassword, reused: false };
    },
    async resetTemporaryPassword({ subject }) {
      const temporaryPassword = generateTemporaryPassword();
      reset.push({ subject, password: temporaryPassword });
      return { temporaryPassword };
    },
    async changeEmail() {},
    async deleteAccount() {},
  };
  return { port, created, reset };
}

const appWith = (accounts?: AccountProvisionerPort) => {
  const deps = createProductionDeps(createTxRunner(env.db));
  deps.accounts = accounts;
  return createApp({
    deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: env.A.userIds[0]!,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: GRANTS.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
      }),
    ),
  });
};

const invite = (app: ReturnType<typeof appWith>, key?: string, n = ++seq) =>
  request(app)
    .post(`/v1/connectors/${CON}/users`)
    .set('Idempotency-Key', key ?? `tpw_${n}_${Math.random().toString(36).slice(2, 8)}`)
    .send({ displayName: 'Synthetic Partner', email: `partner${n}@tpw.example.com` });

beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Temp Connector', 'Synthetic Contact', '+919876500701', $3, 'con-tpw@example.com', $4,
             $5, $6, 'XXXXX1234X', $7, $8, 'ACTIVE', 'iso', 'iso')`,
    [
      CON,
      env.A.tenantId,
      sha('m-tpw'),
      sha('e-tpw'),
      Buffer.from('synthetic'),
      sha('p-tpw'),
      env.A.branchId,
      env.A.userIds[0],
    ],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-CTPW connector portal temporary passwords', () => {
  it('TEST-CTPW-01 an invitation with temporary passwords on returns a one-time password, and the login is made now', async () => {
    const fake = fakeProvisioner();
    const res = await invite(appWith(fake.port));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.temporaryPassword).toMatch(PASSWORD_SHAPE);
    expect(fake.created).toHaveLength(1);
    expect(fake.created[0]!.password).toBe(res.body.temporaryPassword);
    const row = await env.admin.query(
      `select idp_subject, status, user_type from app.app_user where id = $1`,
      [res.body.id],
    );
    expect(row.rows[0]).toMatchObject({
      idp_subject: fake.created[0]!.subject,
      status: 'INVITED',
      user_type: 'CONNECTOR',
    });
    const inv = await env.admin.query(
      `select status, delivery_state from app.staff_invitation where user_id = $1`,
      [res.body.id],
    );
    expect(inv.rows).toEqual([{ status: 'PENDING', delivery_state: 'SENT' }]);
  });

  it('TEST-CTPW-02 the password is never stored or audited, and a replay of the same key carries none', async () => {
    const fake = fakeProvisioner();
    const app = appWith(fake.port);
    const key = 'tpw_replay_000002';
    const first = await invite(app, key, 900);
    expect(first.status).toBe(201);
    const again = await invite(app, key, 900);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.temporaryPassword).toBeUndefined();
    expect(fake.created).toHaveLength(1);
    const password = first.body.temporaryPassword as string;
    const audit = await env.admin.query(`select action, after from app.audit_event where entity_id = $1`, [
      first.body.id,
    ]);
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['connector.portal_user_invited', 'connector.portal_temporary_password_issued']),
    );
    expect(JSON.stringify(audit.rows)).not.toContain(password);
  });

  it('TEST-CTPW-03 resend gives the invited login a new password instead of an e-mail', async () => {
    const fake = fakeProvisioner();
    const app = appWith(fake.port);
    const first = await invite(app);
    const res = await request(app).post(`/v1/connectors/${CON}/users/${first.body.id}/invitation/resend`);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(res.body.temporaryPassword).toMatch(PASSWORD_SHAPE);
    expect(res.body.temporaryPassword).not.toBe(first.body.temporaryPassword);
    expect(fake.reset).toHaveLength(1);
    expect(fake.reset[0]!.subject).toBe(fake.created[0]!.subject);
  });

  it('TEST-CTPW-04 a login that has signed in cannot be given a password this way', async () => {
    const fake = fakeProvisioner();
    const app = appWith(fake.port);
    const first = await invite(app);
    await env.admin.query(`update app.app_user set status = 'ACTIVE' where id = $1`, [first.body.id]);
    const res = await request(app).post(`/v1/connectors/${CON}/users/${first.body.id}/invitation/resend`);
    expect(res.status).toBe(409);
    expect(fake.reset).toHaveLength(0);
  });

  it('TEST-CTPW-05 with temporary passwords off the invitation is queued for e-mail as before, with no password', async () => {
    const res = await invite(appWith(undefined));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.temporaryPassword).toBeUndefined();
    const inv = await env.admin.query(`select delivery_state from app.staff_invitation where user_id = $1`, [
      res.body.id,
    ]);
    expect(inv.rows).toEqual([{ delivery_state: 'QUEUED' }]);
  });
});
