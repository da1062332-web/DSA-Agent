// A signed-in person changes their own sign-in e-mail (owner decision 2026-12-15): POST /v1/me/email, for staff and for a connector
// portal login alike. The current password is checked by the account service; the sign-in account and the user record change
// together, only the caller's own row, and the audit record never holds the address. Fake account service; synthetic data only.
import type { AccountProvisionerPort } from '../src/accounts/port';
import { AppError } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const WRONG = 'wrong-password';
const calls: { subject: string; newEmail: string }[] = [];

const accounts: AccountProvisionerPort = {
  async createWithTemporaryPassword() {
    throw new Error('not used');
  },
  async resetTemporaryPassword() {
    throw new Error('not used');
  },
  async changeEmail({ subject, newEmail, currentPassword }) {
    if (currentPassword === WRONG) {
      throw AppError.of('VALIDATION_ERROR', 'The current password is not correct.', [
        { field: 'currentPassword', issue: 'INCORRECT' },
      ]);
    }
    calls.push({ subject, newEmail });
  },
  async deleteAccount() {},
};

const appAs = (userId: string, userType: 'STAFF' | 'CONNECTOR', withAccounts = true) => {
  const deps = createProductionDeps(createTxRunner(env.db));
  deps.accounts = withAccounts ? accounts : undefined;
  return createApp({
    deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: userId,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        userType,
        grants: [],
      }),
    ),
  });
};

const emailOf = async (id: string) =>
  (await env.admin.query(`select email::text as email from app.app_user where id = $1`, [id])).rows[0]?.email;

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-ME-EMAIL change my own sign-in e-mail', () => {
  it('TEST-ME-EMAIL-01 a staff user changes their e-mail; the record follows and the audit holds no address', async () => {
    const id = env.A.userIds[0]!;
    const res = await request(appAs(id, 'STAFF'))
      .post('/v1/me/email')
      .send({ email: 'New.Address@Example.com', currentPassword: 'current-pass' });
    expect(res.status, JSON.stringify(res.body)).toBe(204);
    expect(await emailOf(id)).toBe('new.address@example.com');
    expect(calls.at(-1)?.newEmail).toBe('new.address@example.com');
    const audit = await env.admin.query(
      `select action, after from app.audit_event where entity_id = $1 and action = 'user.own_email_changed'`,
      [id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows)).not.toContain('example.com');
  });

  it('TEST-ME-EMAIL-02 a wrong current password changes nothing', async () => {
    const id = env.A.userIds[1] ?? env.A.userIds[0]!;
    const before = await emailOf(id);
    const res = await request(appAs(id, 'STAFF'))
      .post('/v1/me/email')
      .send({ email: 'other@example.com', currentPassword: WRONG });
    expect(res.status).toBe(422);
    expect(await emailOf(id)).toBe(before);
  });

  it('TEST-ME-EMAIL-03 a bad address or extra field is refused', async () => {
    const app = appAs(env.A.userIds[0]!, 'STAFF');
    expect(
      (await request(app).post('/v1/me/email').send({ email: 'nope', currentPassword: 'x' })).status,
    ).toBe(422);
    expect(
      (await request(app).post('/v1/me/email').send({ email: 'a@b.com', currentPassword: 'x', userId: 'u' }))
        .status,
    ).toBe(422);
  });

  it('TEST-ME-EMAIL-04 a connector portal login may use this one route and no other internal one', async () => {
    const id = env.A.userIds[0]!;
    const app = appAs(id, 'CONNECTOR');
    const ok = await request(app)
      .post('/v1/me/email')
      .send({ email: 'partner@example.com', currentPassword: 'x' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(204);
    const other = await request(app).get('/v1/users');
    expect(other.status).toBe(403);
  });

  it('TEST-ME-EMAIL-05 with the account service off the answer says so, and nothing changes', async () => {
    const id = env.A.userIds[0]!;
    const before = await emailOf(id);
    const res = await request(appAs(id, 'STAFF', false))
      .post('/v1/me/email')
      .send({ email: 'x@example.com', currentPassword: 'x' });
    expect(res.status).toBe(503);
    expect(await emailOf(id)).toBe(before);
  });
});
