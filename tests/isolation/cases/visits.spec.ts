// TEST-SEC-001 cases for field visit planning (task F-06, migration 0171): VIS-POST-VISIT-PLANS, VIS-GET-VISIT-PLANS,
// VIS-GET-VISIT-PLANS-SUMMARY, VIS-PATCH-VISIT-PLANS-BY-ID, VIS-POST-VISIT-PLANS-BY-ID-VISITED and VIS-POST-VISIT-PLANS-BY-ID-MISSED.
// Tenant B holds every permission it could need and can neither plan a visit to tenant A's lead, nor see, change, visit or miss tenant A's
// plan, nor see it counted in a summary.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const codes: PermissionCode[] = [...ALL_ADMIN, 'activity.create', 'attendance.manage'];
const DAY = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
const PLAN_A = 'vpl_iso_visit_a';
const LEAD_A = 'lead_iso_visit_a';

beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                           created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Visit Lead', '+919876500811', decode('000000000000000000000000000000d1', 'hex'), 'PL', 'REFERRAL',
             $4, 'iso', 'iso')`,
    [LEAD_A, env.A.tenantId, env.A.branchId, env.A.userIds[0]],
  );
  await env.admin.query(
    `insert into app.visit_plan (id, tenant_id, owner_user_id, branch_id, visit_date, subject_type, subject_id, planned_slot,
                                 created_by, updated_by)
     values ($1, $2, $3, $4, $5::date, 'LEAD', $6, 1, 'iso', 'iso')`,
    [PLAN_A, env.A.tenantId, env.A.userIds[0], env.A.branchId, DAY, LEAD_A],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const planOf = async () =>
  (
    await env.admin.query(`select status, lock_version, planned_slot from app.visit_plan where id = $1`, [
      PLAN_A,
    ])
  ).rows[0];

describe('TEST-SEC-001 field visits: tenants never cross', () => {
  it('VIS-POST-VISIT-PLANS: tenant B cannot plan a visit to tenant A’s lead', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post('/v1/visit-plans')
      .set('Idempotency-Key', 'iso-vis-b-0001')
      .send({ visitDate: DAY, subjectType: 'LEAD', subjectId: LEAD_A });
    expect(res.status).toBe(404);
    const rows = await env.admin.query(`select count(*)::int as n from app.visit_plan where tenant_id = $1`, [
      env.B.tenantId,
    ]);
    expect(rows.rows[0].n).toBe(0);
  });

  it('VIS-GET-VISIT-PLANS: tenant B does not see tenant A’s plans, and cannot ask for tenant A’s person', async () => {
    const own = await request(env.appAs(env.A, codes)).get(`/v1/visit-plans?date=${DAY}`);
    expect(own.status).toBe(200);
    const other = await request(env.appAs(env.B, codes)).get(
      `/v1/visit-plans?date=${DAY}&ownerUserId=${env.A.userIds[0]}`,
    );
    expect(other.status).toBe(404);
    const mine = await request(env.appAs(env.B, codes)).get(`/v1/visit-plans?date=${DAY}`);
    expect(mine.body.data).toEqual([]);
  });

  it('VIS-GET-VISIT-PLANS-SUMMARY: tenant A’s plan is not counted for tenant B', async () => {
    const other = await request(env.appAs(env.B, codes)).get(`/v1/visit-plans/summary?date=${DAY}`);
    expect(other.status).toBe(200);
    expect(other.body.data).toEqual([]);
  });

  it('VIS-PATCH-VISIT-PLANS-BY-ID: tenant B finds tenant A’s plan unknown and cannot cancel it', async () => {
    const res = await request(env.appAs(env.B, codes))
      .patch(`/v1/visit-plans/${PLAN_A}`)
      .set('If-Match', '"0"')
      .send({ status: 'CANCELLED' });
    expect(res.status).toBe(404);
    expect((await planOf()).status).toBe('PLANNED');
  });

  it('VIS-POST-VISIT-PLANS-BY-ID-VISITED: tenant B cannot mark tenant A’s plan visited', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/visit-plans/${PLAN_A}/visited`)
      .set('Idempotency-Key', 'iso-vis-b-0002')
      .set('If-Match', '"0"')
      .send({});
    expect(res.status).toBe(404);
    expect((await planOf()).status).toBe('PLANNED');
  });

  it('VIS-POST-VISIT-PLANS-BY-ID-MISSED: tenant B cannot mark tenant A’s plan missed', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/visit-plans/${PLAN_A}/missed`)
      .set('If-Match', '"0"')
      .send({ reason: 'Synthetic reason' });
    expect(res.status).toBe(404);
    expect((await planOf()).status).toBe('PLANNED');
    const tasks = await env.admin.query(
      `select count(*)::int as n from app.task where idempotency_key = $1`,
      [`visit-missed:${PLAN_A}`],
    );
    expect(tasks.rows[0].n).toBe(0);
  });

  it('TEST-VIS-ISO the same person id in tenant A is the owner only for tenant A', async () => {
    // Tenant A reads its own plan back, so the cases above refused tenant B for tenancy and not because the plan was missing.
    const own = await request(env.appAs(env.A, codes, 0)).get(`/v1/visit-plans?date=${DAY}`);
    expect(own.status).toBe(200);
    expect(own.body.data.map((p: { id: string }) => p.id)).toEqual([PLAN_A]);
  });
});
