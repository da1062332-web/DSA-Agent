// TEST-SEC-001 cases for staff incentives (task F-04, migration 0180): every INC- operation. The tenant comes only from the token: tenant B
// reads and changes its own plans, runs and lines, never tenant A's; a tenant A id answers 404 to tenant B; and tenant B's run never holds a
// line of a tenant A user, even when both tenants have a role with the same code.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const codes: PermissionCode[] = ['incentive.read', 'incentive.manage', 'incentive.approve', 'export.run'];
const ROLE = 'ROLE-INCENTIVE-ISO';
const now = new Date();
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const PERIOD = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
const PLAN = {
  name: 'Iso leads',
  roleCode: ROLE,
  metricCode: 'LEAD_COUNT',
  slabs: [{ minAchievementPct: 100, fixedAmount: '1000.00' }],
  effectiveFrom: PERIOD,
};
let k = 0;
const idem = () => `idem-inc-iso-${++k}-${Date.now()}`;
const as = (t: 'A' | 'B', i: 0 | 1 = 0, c: PermissionCode[] = codes) => env.appAs(env[t], c, i);

let planA = '';
let runA = '';
let lineA = '';
let runAVersion = 0;
let lineAVersion = 0;

async function roleFor(t: 'A' | 'B') {
  const f = env[t];
  await env.admin.query(
    `insert into app.role (id, tenant_id, code, name, created_by) values ($1, $2, $3, 'Iso RM', 'iso')`,
    [`rol_inc_iso_${t}`, f.tenantId, ROLE],
  );
  for (const [i, u] of f.userIds.entries()) {
    await env.admin.query(
      `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, effective_range, created_by)
       values ($1, $2, $3, $4, 'OWN', '{}', tstzrange('2020-01-01', null, '[)'), 'iso')`,
      [`ura_inc_iso_${t}${i}`, f.tenantId, u, `rol_inc_iso_${t}`],
    );
  }
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await roleFor('A');
  await roleFor('B');
  const plan = await request(as('A'))
    .post('/v1/staff-incentives/plans')
    .set('Idempotency-Key', idem())
    .send(PLAN);
  planA = plan.body.id;
  const run = await request(as('A'))
    .post('/v1/staff-incentives/runs')
    .set('Idempotency-Key', idem())
    .send({ period: PERIOD });
  runA = run.body.id;
  runAVersion = run.body.lockVersion;
  lineA = run.body.lines[0].id;
  lineAVersion = run.body.lines[0].lockVersion;
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const runRow = async () =>
  (
    await env.admin.query(
      `select status, total_amount, lock_version from app.staff_incentive_run where id = $1`,
      [runA],
    )
  ).rows[0];

describe('TEST-SEC-001 staff incentives: tenants never cross', () => {
  it("INC-GET-PLANS and INC-POST-PLANS: tenant B sees only its own plans, and its plan does not clash with tenant A's", async () => {
    expect(planA).toMatch(/^sip_/);
    const b = await request(as('B')).get('/v1/staff-incentives/plans');
    expect(b.body.data).toEqual([]);
    const created = await request(as('B'))
      .post('/v1/staff-incentives/plans')
      .set('Idempotency-Key', idem())
      .send(PLAN);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const a = await request(as('A')).get('/v1/staff-incentives/plans');
    expect(a.body.data.map((p: { id: string }) => p.id)).toEqual([planA]);
  });

  it("INC-PUT-PLANS-BY-ID: tenant A's plan is 404 to tenant B", async () => {
    const res = await request(as('B'))
      .put(`/v1/staff-incentives/plans/${planA}`)
      .set('If-Match', '"0"')
      .send({ status: 'RETIRED' });
    expect(res.status).toBe(404);
    const row = await env.admin.query(`select status from app.staff_incentive_plan where id = $1`, [planA]);
    expect(row.rows[0].status).toBe('ACTIVE');
  });

  it('INC-POST-RUNS and INC-GET-RUNS: tenant B prepares the same month with only its own users', async () => {
    expect(runA).toMatch(/^sir_/);
    const res = await request(as('B'))
      .post('/v1/staff-incentives/runs')
      .set('Idempotency-Key', idem())
      .send({ period: PERIOD });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const users = res.body.lines.map((l: { userId: string }) => l.userId).sort();
    expect(users).toEqual([...env.B.userIds].sort());
    const list = await request(as('B')).get('/v1/staff-incentives/runs');
    expect(list.body.data.map((r: { id: string }) => r.id)).toEqual([res.body.id]);
  });

  it("INC-GET-RUNS-BY-ID, INC-GET-RUNS-PAYROLL-FILE: tenant A's run is 404 to tenant B", async () => {
    expect((await request(as('B')).get(`/v1/staff-incentives/runs/${runA}`)).status).toBe(404);
    expect((await request(as('B')).get(`/v1/staff-incentives/runs/${runA}/payroll-file`)).status).toBe(404);
  });

  it("INC-PATCH-LINES-BY-ID: tenant A's line is 404 to tenant B and is unchanged", async () => {
    const res = await request(as('B'))
      .patch(`/v1/staff-incentives/lines/${lineA}`)
      .set('If-Match', `"${lineAVersion}"`)
      .send({ adjustmentAmount: '100.00', reason: 'Cross tenant' });
    expect(res.status).toBe(404);
    const row = await env.admin.query(
      `select adjustment_amount::text as a from app.staff_incentive_line where id = $1`,
      [lineA],
    );
    expect(row.rows[0].a).toBe('0.00');
  });

  it("INC-POST-RUNS-APPROVAL and INC-POST-RUNS-CANCELLATION: tenant A's run is 404 to tenant B and stays a draft", async () => {
    const before = await runRow();
    const approve = await request(as('B', 1))
      .post(`/v1/staff-incentives/runs/${runA}/approval`)
      .set('If-Match', `"${runAVersion}"`);
    expect(approve.status).toBe(404);
    const cancel = await request(as('B'))
      .post(`/v1/staff-incentives/runs/${runA}/cancellation`)
      .set('If-Match', `"${runAVersion}"`)
      .send({ reason: 'Cross tenant' });
    expect(cancel.status).toBe(404);
    expect(await runRow()).toEqual(before);
  });

  it("INC-GET-ME: a tenant B user never sees a tenant A line, even with tenant A's run approved", async () => {
    const ok = await request(as('A', 1))
      .post(`/v1/staff-incentives/runs/${runA}/approval`)
      .set('If-Match', `"${runAVersion}"`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const a = await request(as('A', 0, [])).get('/v1/staff-incentives/me');
    expect(a.body.data).toHaveLength(1);
    const b = await request(as('B', 0, [])).get('/v1/staff-incentives/me');
    expect(b.status).toBe(200);
    expect(b.body.data).toEqual([]);
  });
});
