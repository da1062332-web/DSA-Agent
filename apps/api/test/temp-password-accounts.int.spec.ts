// Temporary-password accounts (owner decision 2026-12-10) against a real database, with a fake account provisioner standing in for
// Supabase Auth: new staff (API-USR-001) and a new tenant's first owner (API-TEN-001) get a random temporary password that is shown
// once, never stored or audited, and the first password sign-in activates them through the unchanged path. Synthetic data only.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PermissionCode } from '@dsa/contracts';
import { createPrincipalResolver } from '@dsa/kernel';
import { generateTemporaryPassword, type AccountProvisionerPort } from '../src/accounts/port';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

const PLATFORM = 'ten_01M4ZG67WTS51Q0XN7F1Y9CCYG';
const OPS: PermissionCode[] = ['platform.console', 'platform.tenant.create'];
const ADMIN: PermissionCode[] = ['user.manage', 'user.invite', 'role.manage'];
let env: IsolationEnv;

/** Records what it was asked, and mints a fresh subject and password the way the Supabase implementation does. */
function fakeProvisioner() {
  const created: { email: string; tenantId: string; subject: string; password: string }[] = [];
  const reset: { subject: string; password: string }[] = [];
  const deleted: string[] = [];
  const port: AccountProvisionerPort = {
    async createWithTemporaryPassword({ email, tenantId }) {
      const subject = randomUUID();
      const temporaryPassword = generateTemporaryPassword();
      created.push({ email, tenantId, subject, password: temporaryPassword });
      return { subject, temporaryPassword, reused: false };
    },
    async resetTemporaryPassword({ subject }) {
      const temporaryPassword = generateTemporaryPassword();
      reset.push({ subject, password: temporaryPassword });
      return { temporaryPassword };
    },
    async changeEmail() {},
    async deleteAccount(subject) {
      deleted.push(subject);
    },
  };
  return { port, created, reset, deleted };
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ('usr_tp_op1', $1, 'sub-tp-op1', 'op1@platform.example.com', 'Operator', 'br_01M4ZJ8H51XBQ0A3RWZSBVRZAP', 'iso', 'iso')`,
    [PLATFORM],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const operatorApp = (accounts?: AccountProvisionerPort) => {
  const deps = createProductionDeps(createTxRunner(env.db));
  deps.accounts = accounts;
  return createApp({
    deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: 'usr_tp_op1',
        tenantId: PLATFORM,
        authTime: new Date().toISOString(),
        grants: OPS.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      }),
    ),
  });
};

const PASSWORD_SHAPE = /^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/;

describe('TEST-TEMPPW-INT temporary-password accounts', () => {
  it('TEST-TEMPPW-INT-01 a new staff member gets a one-time password; the user is bound and the invitation SENT, nothing secret is stored', async () => {
    const fake = fakeProvisioner();
    env.deps.accounts = fake.port;
    try {
      const app = env.appAs(env.A, ADMIN);
      const body = {
        email: 'Temp.Staff@tp.example.com',
        displayName: 'Temp Staff',
        primaryBranchId: env.A.branchId,
      };
      const key = 'tp_staff_00000001';
      const res = await request(app).post('/v1/users/invitations').set('Idempotency-Key', key).send(body);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.body.status).toBe('INVITED');
      expect(res.body.temporaryPassword).toMatch(PASSWORD_SHAPE);
      expect(res.body.temporaryPassword).toBe(fake.created[0]!.password);

      const row = (
        await env.admin.query(
          `select u.idp_subject, i.status, i.delivery_state from app.app_user u
             join app.staff_invitation i on i.user_id = u.id where u.id = $1`,
          [res.body.id],
        )
      ).rows[0];
      expect(row).toMatchObject({
        idp_subject: fake.created[0]!.subject,
        status: 'PENDING',
        delivery_state: 'SENT',
      });

      // The password is nowhere in the database: not in the audit trail, not in the stored idempotent answer.
      const secret = fake.created[0]!.password;
      const audit = await env.admin.query(
        `select count(*)::int n from app.audit_event where after::text like $1`,
        [`%${secret}%`],
      );
      expect(audit.rows[0].n).toBe(0);
      const idem = await env.admin.query(
        `select count(*)::int n from app.idempotency_key where response_body::text like $1`,
        [`%${secret}%`],
      );
      expect(idem.rows[0].n).toBe(0);

      // A replay of the same request returns the same user, without a password and without making a second account.
      const again = await request(app).post('/v1/users/invitations').set('Idempotency-Key', key).send(body);
      expect(again.body.id).toBe(res.body.id);
      expect(again.body.temporaryPassword).toBeUndefined();
      expect(fake.created).toHaveLength(1);
    } finally {
      env.deps.accounts = undefined;
    }
  });

  it('TEST-TEMPPW-INT-02 the first password sign-in with that account activates the user (an administrator never does)', async () => {
    const fake = fakeProvisioner();
    env.deps.accounts = fake.port;
    try {
      const app = env.appAs(env.A, ADMIN);
      const res = await request(app)
        .post('/v1/users/invitations')
        .set('Idempotency-Key', 'tp_staff_00000002')
        .send({
          email: 'first.login@tp.example.com',
          displayName: 'First Login',
          primaryBranchId: env.A.branchId,
        });
      expect(res.status).toBe(201);
      const resolver = createPrincipalResolver(createTxRunner(env.db));
      const principal = await resolver.resolve(
        {
          subject: fake.created[0]!.subject,
          tenantId: env.A.tenantId,
          aal: 'aal1',
          mfaVerifiedAt: null,
          email: 'first.login@tp.example.com',
          authMethods: ['password'],
        },
        { correlationId: 'corr_tp_login', now: new Date() },
      );
      expect(principal.id).toBe(res.body.id);
      const status = await env.admin.query(`select status from app.app_user where id = $1`, [res.body.id]);
      expect(status.rows[0].status).toBe('ACTIVE');
    } finally {
      env.deps.accounts = undefined;
    }
  });

  it('TEST-TEMPPW-INT-03 a new temporary password can be issued to a user who has not signed in; never to an active user or without the switch', async () => {
    const fake = fakeProvisioner();
    env.deps.accounts = fake.port;
    try {
      const app = env.appAs(env.A, ADMIN);
      const made = await request(app)
        .post('/v1/users/invitations')
        .set('Idempotency-Key', 'tp_staff_00000003')
        .send({
          email: 'lost.password@tp.example.com',
          displayName: 'Lost Password',
          primaryBranchId: env.A.branchId,
        });
      expect(made.status).toBe(201);
      const again = await request(app).post(`/v1/users/${made.body.id}/temporary-password`);
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(again.headers['cache-control']).toContain('no-store');
      expect(again.body.temporaryPassword).toMatch(PASSWORD_SHAPE);
      expect(again.body.temporaryPassword).not.toBe(made.body.temporaryPassword);
      expect(fake.reset[0]!.subject).toBe(fake.created[0]!.subject);

      // An active user (the first fixture user) cannot be given one: that would be a way to take over a working account.
      const active = await request(app).post(`/v1/users/${env.A.userIds[1]}/temporary-password`);
      expect(active.status).toBe(409);
      expect(active.body.error.code).toBe('INVALID_STATE');

      // Another tenant's user is not found.
      const other = await request(env.appAs(env.B, ADMIN)).post(
        `/v1/users/${made.body.id}/temporary-password`,
      );
      expect(other.status).toBe(404);
    } finally {
      env.deps.accounts = undefined;
    }
    const off = await request(env.appAs(env.A, ADMIN)).post('/v1/users/usr_nobody/temporary-password');
    expect(off.status).toBeGreaterThanOrEqual(400);
    expect(off.body.temporaryPassword).toBeUndefined();
  });

  it('TEST-TEMPPW-INT-04 a new tenant gets its owner a one-time password; the owner is bound and the invitation SENT in the new tenant', async () => {
    const fake = fakeProvisioner();
    const app = operatorApp(fake.port);
    const res = await request(app)
      .post('/platform/v1/tenants')
      .set('Idempotency-Key', 'tp_tenant_0000001')
      .send({
        slug: 'temp-pass-dsa',
        legalName: 'Temp Pass DSA Pvt Ltd',
        tenantType: 'DSA_ORG',
        admin: { email: 'Owner@Temp-Pass.example.com', displayName: 'Temp Owner' },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.temporaryPassword).toMatch(PASSWORD_SHAPE);
    expect(res.body.adminStatus).toBe('INVITED');
    expect(fake.created[0]).toMatchObject({ email: 'owner@temp-pass.example.com', tenantId: res.body.id });

    const row = (
      await env.admin.query(
        `select u.idp_subject, u.status, i.status as inv_status, i.delivery_state, i.tenant_id
           from app.app_user u join app.staff_invitation i on i.user_id = u.id where u.id = $1`,
        [res.body.adminUserId],
      )
    ).rows[0];
    expect(row).toMatchObject({
      idp_subject: fake.created[0]!.subject,
      status: 'INVITED',
      inv_status: 'PENDING',
      delivery_state: 'SENT',
      tenant_id: res.body.id,
    });

    const secret = fake.created[0]!.password;
    const audit = await env.admin.query(
      `select count(*)::int n from app.audit_event where after::text like $1`,
      [`%${secret}%`],
    );
    expect(audit.rows[0].n).toBe(0);

    // The owner's first password sign-in activates them in their own tenant.
    const resolver = createPrincipalResolver(createTxRunner(env.db));
    const principal = await resolver.resolve(
      {
        subject: fake.created[0]!.subject,
        tenantId: res.body.id,
        aal: 'aal1',
        mfaVerifiedAt: null,
        email: 'owner@temp-pass.example.com',
        authMethods: ['password'],
      },
      { correlationId: 'corr_tp_owner', now: new Date() },
    );
    expect(principal.id).toBe(res.body.adminUserId);
  });

  it('TEST-TEMPPW-INT-05 the super admin can send a new owner invitation: a new one-time password with the switch on, only while the owner has not signed in', async () => {
    const fake = fakeProvisioner();
    const app = operatorApp(fake.port);
    const made = await request(app)
      .post('/platform/v1/tenants')
      .set('Idempotency-Key', 'tp_tenant_0000002')
      .send({
        slug: 'resend-pass-dsa',
        legalName: 'Resend Pass DSA Pvt Ltd',
        tenantType: 'DSA_ORG',
        admin: { email: 'owner@resend-pass.example.com', displayName: 'Resend Owner' },
      });
    expect(made.status, JSON.stringify(made.body)).toBe(201);

    const again = await request(app).post(`/platform/v1/tenants/${made.body.id}/owner-invitation`);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.headers['cache-control']).toContain('no-store');
    expect(again.body).toMatchObject({ tenantId: made.body.id, delivery: 'TEMP_PASSWORD' });
    expect(again.body.temporaryPassword).toMatch(PASSWORD_SHAPE);
    expect(again.body.temporaryPassword).not.toBe(made.body.temporaryPassword);
    expect(fake.reset[0]!.subject).toBe(fake.created[0]!.subject);
    expect(JSON.stringify(again.body)).not.toContain('resend-pass.example.com');

    // Once the owner has signed in there is nothing to resend.
    const resolver = createPrincipalResolver(createTxRunner(env.db));
    await resolver.resolve(
      {
        subject: fake.created[0]!.subject,
        tenantId: made.body.id,
        aal: 'aal1',
        mfaVerifiedAt: null,
        email: 'owner@resend-pass.example.com',
        authMethods: ['password'],
      },
      { correlationId: 'corr_tp_resend', now: new Date() },
    );
    const late = await request(app).post(`/platform/v1/tenants/${made.body.id}/owner-invitation`);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('INVALID_STATE');

    const unknown = await request(app).post('/platform/v1/tenants/ten_does_not_exist/owner-invitation');
    expect(unknown.status).toBe(404);
  });

  it('TEST-TEMPPW-INT-06 with the switch off the super admin resend queues a new invitation e-mail for the worker, and a second one at once is refused', async () => {
    const app = operatorApp();
    const made = await request(app)
      .post('/platform/v1/tenants')
      .set('Idempotency-Key', 'tp_tenant_0000003')
      .send({
        slug: 'resend-mail-dsa',
        legalName: 'Resend Mail DSA Pvt Ltd',
        tenantType: 'DSA_ORG',
        admin: { email: 'owner@resend-mail.example.com', displayName: 'Mail Owner' },
      });
    expect(made.status).toBe(201);
    expect(made.body.temporaryPassword).toBeUndefined();

    const first = await request(app).post(`/platform/v1/tenants/${made.body.id}/owner-invitation`);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ delivery: 'EMAIL' });
    expect(first.body.temporaryPassword).toBeUndefined();
    const row = (
      await env.admin.query(
        `select status, delivery_state, tenant_id from app.staff_invitation where user_id = $1`,
        [made.body.adminUserId],
      )
    ).rows[0];
    expect(row).toMatchObject({ status: 'PENDING', delivery_state: 'QUEUED', tenant_id: made.body.id });

    const second = await request(app).post(`/platform/v1/tenants/${made.body.id}/owner-invitation`);
    expect(second.status).toBe(409);
  });

  it('TEST-TEMPPW-INT-07 the super admin picks the method: e-mail even when passwords are on, a password only when they are on', async () => {
    const fake = fakeProvisioner();
    const on = operatorApp(fake.port);
    const made = await request(on)
      .post('/platform/v1/tenants')
      .set('Idempotency-Key', 'tp_tenant_0000004')
      .send({
        slug: 'resend-pick-dsa',
        legalName: 'Resend Pick DSA Pvt Ltd',
        tenantType: 'DSA_ORG',
        admin: { email: 'owner@resend-pick.example.com', displayName: 'Pick Owner' },
      });
    expect(made.status).toBe(201);
    // The account made at creation counts as a send: step past the one-minute gap that guards against e-mail floods.
    await env.admin.query(
      `update app.staff_invitation set requested_at = now() - interval '2 minutes' where user_id = $1`,
      [made.body.adminUserId],
    );
    const mail = await request(on)
      .post(`/platform/v1/tenants/${made.body.id}/owner-invitation`)
      .send({ method: 'EMAIL' });
    expect(mail.status, JSON.stringify(mail.body)).toBe(200);
    expect(mail.body).toMatchObject({ delivery: 'EMAIL' });
    expect(mail.body.temporaryPassword).toBeUndefined();

    const off = operatorApp();
    const refused = await request(off)
      .post(`/platform/v1/tenants/${made.body.id}/owner-invitation`)
      .send({ method: 'TEMP_PASSWORD' });
    expect(refused.status).toBe(503);
    const bad = await request(off)
      .post(`/platform/v1/tenants/${made.body.id}/owner-invitation`)
      .send({ method: 'SMS' });
    expect(bad.status).toBe(422);
  });

  it('TEST-TEN-PRESET-01 the Small DSA starter adds four staff roles with their permissions, never a platform.* code; Owner only adds none', async () => {
    const app = operatorApp();
    const small = await request(app)
      .post('/platform/v1/tenants')
      .set('Idempotency-Key', 'tp_tenant_0000005')
      .send({
        slug: 'preset-small-dsa',
        legalName: 'Preset Small DSA Pvt Ltd',
        tenantType: 'DSA_ORG',
        rolePreset: 'SMALL_DSA',
        admin: { email: 'owner@preset-small.example.com', displayName: 'Small Owner' },
      });
    expect(small.status, JSON.stringify(small.body)).toBe(201);
    expect(small.body).toMatchObject({ rolePreset: 'SMALL_DSA', staffRolesCreated: 4 });
    const roles = (
      await env.admin.query(
        `select r.code, count(rp.permission_code)::int as n,
                bool_or(rp.permission_code like 'platform.%') as platform,
                bool_or(rp.permission_code = 'incentive.own') as own
           from app.role r left join app.role_permission rp on rp.role_id = r.id
          where r.tenant_id = $1 group by r.code order by r.code`,
        [small.body.id],
      )
    ).rows;
    expect(roles.map((r) => r.code)).toEqual([
      'ROLE-FINANCE-EXEC',
      'ROLE-LOAN-OPS',
      'ROLE-ORG-OWNER',
      'ROLE-RM',
      'ROLE-SALES-EXEC',
    ]);
    const by = Object.fromEntries(roles.map((r) => [r.code, r]));
    expect(by['ROLE-RM'].n).toBeGreaterThan(40);
    expect(by['ROLE-SALES-EXEC'].n).toBe(16); // M-195 adds calling_list.work
    expect(roles.some((r) => r.platform)).toBe(false);
    for (const c of ['ROLE-RM', 'ROLE-SALES-EXEC', 'ROLE-LOAN-OPS', 'ROLE-FINANCE-EXEC'])
      expect(by[c].own).toBe(true);
    expect(by['ROLE-ORG-OWNER'].own).toBeFalsy();
    // None of the staff roles can manage users or roles.
    const risky = await env.admin.query(
      `select count(*)::int as n from app.role_permission rp join app.role r on r.id = rp.role_id
        where r.tenant_id = $1 and r.code <> 'ROLE-ORG-OWNER'
          and rp.permission_code in ('user.manage','role.manage','org.manage','config.manage','audit.seal','rule.publish')`,
      [small.body.id],
    );
    expect(risky.rows[0].n).toBe(0);

    const plain = await request(app)
      .post('/platform/v1/tenants')
      .set('Idempotency-Key', 'tp_tenant_0000006')
      .send({
        slug: 'preset-owner-only',
        legalName: 'Preset Owner Only Pvt Ltd',
        tenantType: 'DSA_ORG',
        admin: { email: 'owner@preset-plain.example.com', displayName: 'Plain Owner' },
      });
    expect(plain.status).toBe(201);
    expect(plain.body).toMatchObject({ rolePreset: 'OWNER_ONLY', staffRolesCreated: 0 });
    const n = await env.admin.query(`select count(*)::int as n from app.role where tenant_id = $1`, [
      plain.body.id,
    ]);
    expect(n.rows[0].n).toBe(1);
  });
});
