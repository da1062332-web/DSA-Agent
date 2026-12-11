// TEST-ROLE-SCOPE-001..006 (role audit 2026-12-09). Record scope inside one tenant, by the same rules the live audit checked with the Qloax
// test users: an owner-scoped user (RM, Telecaller) sees only their own leads and applications, a team manager their team's, a branch
// user their branch's; another record opened by id is 404; and a branch-scoped manager cannot give the DSA owner role (finding RA-01).
// Document shares and upload links: document-sharing-scope.spec.ts. Complaints: apps/api/test/grievances.int.spec.ts TEST-GRV-INT-16.
import type { PermissionCode, PermissionGrant } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../apps/api/src/app';
import { fakeAuth, testPrincipal } from '../../../apps/api/test/support/fake-auth';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const L1 = 'lead_01JRSCPEAA1000000000000000'; // owner: user 0, branch 1
const L2 = 'lead_01JRSCPEAA2000000000000000'; // owner: user 1, branch 1
const L3 = 'lead_01JRSCPEAA3000000000000000'; // owned by a queue (no user), branch 2
const A1 = 'app_01JRSCPEBB1000000000000000'; // sales owner: user 0, branch 1
const A2 = 'app_01JRSCPEBB2000000000000000'; // sales owner: user 1, branch 1
const A3 = 'app_01JRSCPEBB3000000000000000'; // sales owner: a third user, branch 2
const USER_3 = 'usr_iso_scope3';
const CUST = 'cust_01JRSCPECC1000000000000000';
const BRANCH_2 = 'br_01JRSCPEDD2000000000000000';
const ROLE_OWNER = 'role_01JRSCPEEE1000000000000000';
const ROLE_RM = 'role_01JRSCPEEE2000000000000000';
const READ: PermissionCode[] = ['lead.read', 'application.read'];
let seq = 0;

interface As {
  user: 0 | 1;
  scope: PermissionGrant['scope'];
  codes?: PermissionCode[];
  branchIds?: string[];
  team?: string[];
}
const appAs = ({ user, scope, codes = READ, branchIds = [], team = [] }: As) =>
  createApp({
    deps: env.deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: env.A.userIds[user],
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        managedTeamMemberIds: team,
        authTime: new Date().toISOString(),
        grants: codes.map((code) => ({ code, scope, branchIds })),
      }),
    ),
  });
const idsOf = (res: request.Response) => (res.body.data as { id: string }[]).map((r) => r.id).sort();

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const [u0, u1] = a.userIds;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.branch (id, tenant_id, organisation_id, code, name, created_by, updated_by)
     values ($1, $2, $3, 'PUN01', 'Second branch', 'iso', 'iso')`,
    [BRANCH_2, a.tenantId, a.orgId],
  );
  // A lead must have an owner (BR-DOM-003, check owner_present): a user or a queue. The third lead sits in a queue, so no user owns it.
  for (const [id, branch, owner, queue, n] of [
    [L1, a.branchId, u0, null, '1'],
    [L2, a.branchId, u1, null, '2'],
    [L3, BRANCH_2, null, a.queueId, '3'],
  ] as const) {
    await q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                             owner_user_id, owner_queue_id, created_by, updated_by)
       values ($1, $2, $3, 'Synthetic Scope Lead', $4, decode($5, 'hex'), 'PL', 'PHONE', $6, $7, 'iso', 'iso')`,
      [id, a.tenantId, branch, `+91987650090${n}`, `090${n}`, owner, queue],
    );
  }
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Scope Customer', $3, 'iso', 'iso')`,
    [CUST, a.tenantId, a.branchId],
  );
  // An application must have a sales owner (not null), so the other branch's application belongs to a third user, in that branch.
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $2, 'sub-iso-scope-3', 'user3@iso-scope.example.com', 'User 3', $3, 'iso', 'iso')`,
    [USER_3, a.tenantId, BRANCH_2],
  );
  for (const [id, branch, owner] of [
    [A1, a.branchId, u0],
    [A2, a.branchId, u1],
    [A3, BRANCH_2, USER_3],
  ] as const) {
    await q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount,
                                         applicant_type, status, sales_owner_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'PL', 300000, 'SALARIED', 'DRAFT', $5, 'iso', 'iso')`,
      [id, a.tenantId, branch, CUST, owner],
    );
  }
  // Two standard roles, as a tenant's own copies (is_template false, as on hosted): the owner's carries approval powers.
  for (const [id, code, perms] of [
    [ROLE_OWNER, 'ROLE-ORG-OWNER', ['payout.approve', 'user.manage', 'role.manage', 'lead.read']],
    [ROLE_RM, 'ROLE-RM', ['lead.read', 'lead.create', 'application.read']],
  ] as const) {
    await q(
      `insert into app.role (id, tenant_id, code, name, is_template, created_by) values ($1, $2, $3, $3, false, 'iso')`,
      [id, a.tenantId, code],
    );
    for (const p of perms) {
      await q(`insert into app.role_permission (tenant_id, role_id, permission_code) values ($1, $2, $3)`, [
        a.tenantId,
        id,
        p,
      ]);
    }
  }
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('record scope by role (role audit 2026-12-09)', () => {
  it('TEST-ROLE-SCOPE-001 an owner-scoped user (RM) lists only their own lead and application', async () => {
    const rm = appAs({ user: 1, scope: 'OWN' });
    expect(idsOf(await request(rm).get('/v1/leads?limit=200'))).toEqual([L2]);
    expect(idsOf(await request(rm).get('/v1/applications?limit=200'))).toEqual([A2]);
  });

  it("TEST-ROLE-SCOPE-002 an owner-scoped user opening another user's lead or application by id gets 404", async () => {
    const rm = appAs({ user: 1, scope: 'OWN' });
    for (const id of [L1, L3]) expect((await request(rm).get(`/v1/leads/${id}`)).status).toBe(404);
    for (const id of [A1, A3]) expect((await request(rm).get(`/v1/applications/${id}`)).status).toBe(404);
    expect((await request(rm).get(`/v1/leads/${L2}`)).status).toBe(200);
  });

  it("TEST-ROLE-SCOPE-003 a team manager sees their own and their team member's records, not another branch's", async () => {
    const tm = appAs({ user: 0, scope: 'TEAM', team: [env.A.userIds[1]] });
    expect(idsOf(await request(tm).get('/v1/leads?limit=200'))).toEqual([L1, L2].sort());
    expect(idsOf(await request(tm).get('/v1/applications?limit=200'))).toEqual([A1, A2].sort());
    expect((await request(tm).get(`/v1/leads/${L3}`)).status).toBe(404);
  });

  it("TEST-ROLE-SCOPE-004 a branch user sees their branch's records only", async () => {
    const br = appAs({ user: 0, scope: 'BRANCH', branchIds: [env.A.branchId] });
    expect(idsOf(await request(br).get('/v1/leads?limit=200'))).toEqual([L1, L2].sort());
    expect(idsOf(await request(br).get('/v1/applications?limit=200'))).toEqual([A1, A2].sort());
    expect((await request(br).get(`/v1/applications/${A3}`)).status).toBe(404);
  });

  it('TEST-ROLE-SCOPE-005 without the read permission the list is 403', async () => {
    const none = appAs({ user: 1, scope: 'TENANT', codes: ['task.read'] });
    expect((await request(none).get('/v1/leads')).status).toBe(403);
    expect((await request(none).get('/v1/applications')).status).toBe(403);
  });

  it('TEST-ROLE-SCOPE-006 a branch manager cannot give the DSA owner role or a company-wide role, but can give RM in their branch', async () => {
    const bm = appAs({
      user: 0,
      scope: 'BRANCH',
      branchIds: [env.A.branchId],
      codes: ['user.manage', 'user.invite', 'lead.read'],
    });
    const target = env.A.userIds[1];
    const give = (roleId: string, scopeType: string, scopeBranchIds: string[] = []) =>
      request(bm)
        .post(`/v1/users/${target}/roles`)
        .set('Idempotency-Key', `role-scope-${seq++}`)
        .send({ roleId, scopeType, scopeBranchIds });
    expect((await give(ROLE_OWNER, 'TENANT')).status).toBe(403);
    expect((await give(ROLE_OWNER, 'BRANCH', [env.A.branchId])).status).toBe(403);
    expect((await give(ROLE_RM, 'TENANT')).status).toBe(403);
    expect((await give(ROLE_RM, 'BRANCH', [BRANCH_2])).status).toBe(403);
    expect((await give(ROLE_RM, 'OWN')).status).toBe(201);
    const held = await env.admin.query(
      `select r.code from app.user_role_assignment a join app.role r on r.id = a.role_id
        where a.user_id = $1 and a.effective_range @> now()`,
      [target],
    );
    expect(held.rows.map((r: { code: string }) => r.code)).toEqual(['ROLE-RM']);
  });
});
