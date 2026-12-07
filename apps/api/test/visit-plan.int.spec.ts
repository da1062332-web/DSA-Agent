// Field visit planning through the API against a real database (task F-06, migration 0171; TEST-VIS). An RM plans a day of visits, marks
// them visited or missed, a manager reads planned against done for their team, and the day-end sweep marks what nobody marked as missed
// with one follow-up task per visit. Synthetic data only.
import type { PermissionCode, Principal, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createVisitDayEndJobHandler } from '../src/modules/crm/visits/day-end-job';
import { istDate } from '../src/modules/crm/visits/service';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const RM1 = 'usr_vis_rm1';
const RM2 = 'usr_vis_rm2';
const MGR = 'usr_vis_mgr';
const LEAD_1 = 'lead_vis_1';
const LEAD_2 = 'lead_vis_2';
const LEAD_3 = 'lead_vis_3';
const LEAD_4 = 'lead_vis_4';
const LEAD_5 = 'lead_vis_5';
const LEAD_6 = 'lead_vis_6';
const DAY_MS = 24 * 60 * 60 * 1000;
const today = () => istDate(new Date());
const inDays = (n: number) => istDate(new Date(Date.now() + n * DAY_MS));
let keySeq = 0;
const key = () => `vis-int-key-${String(++keySeq).padStart(6, '0')}`;

const grants = (codes: PermissionCode[], scope: 'TENANT' | 'TEAM' | 'OWN' = 'TENANT') =>
  codes.map((code) => ({ code, scope, branchIds: [] as string[] }));
const as = (
  id: string,
  codes: PermissionCode[],
  scope: 'TENANT' | 'TEAM' | 'OWN' = 'TENANT',
  overrides: Partial<Principal> = {},
) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: grants(codes, scope),
        ...overrides,
      }),
    ),
  });
const rm1 = () => as(RM1, ['activity.create']);
const rm2 = () => as(RM2, ['activity.create']);
const manager = () => as(MGR, ['attendance.manage'], 'TEAM', { managedTeamMemberIds: [RM1] });
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

const plan = (app: ReturnType<typeof as>, body: object) =>
  request(app).post('/v1/visit-plans').set('Idempotency-Key', key()).send(body);
const visited = (app: ReturnType<typeof as>, id: string, version: number, body: object = {}) =>
  request(app)
    .post(`/v1/visit-plans/${id}/visited`)
    .set('Idempotency-Key', key())
    .set('If-Match', `"${version}"`)
    .send(body);
const missed = (
  app: ReturnType<typeof as>,
  id: string,
  version: number,
  reason = 'The customer was not at home',
) => request(app).post(`/v1/visit-plans/${id}/missed`).set('If-Match', `"${version}"`).send({ reason });

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $4, 'sub-vis-rm1', 'visrm1@vis.example.com', 'Visit RM One', $5, 'iso', 'iso'),
            ($2, $4, 'sub-vis-rm2', 'visrm2@vis.example.com', 'Visit RM Two', $5, 'iso', 'iso'),
            ($3, $4, 'sub-vis-mgr', 'vismgr@vis.example.com', 'Visit Manager', $5, 'iso', 'iso')`,
    [RM1, RM2, MGR, a.tenantId, a.branchId],
  );
  let n = 0;
  for (const [id, owner] of [
    [LEAD_1, RM1],
    [LEAD_2, RM1],
    [LEAD_3, RM1],
    [LEAD_4, RM1],
    [LEAD_5, RM1],
    [LEAD_6, RM2],
  ]) {
    n += 1;
    await q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                             created_by, updated_by)
       values ($1, $2, $3, 'Synthetic Visit Lead', $4, decode($5, 'hex'), 'PL', 'REFERRAL', $6, 'iso', 'iso')`,
      [
        id,
        a.tenantId,
        a.branchId,
        `+91987650070${n}`,
        `000000000000000000000000000000${(0xa0 + n).toString(16)}`,
        owner,
      ],
    );
  }
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('TEST-VIS planning', () => {
  it('TEST-VIS-01 an RM plans visits for today and the days ahead and reads the day back in order', async () => {
    const first = await plan(rm1(), { visitDate: today(), subjectType: 'LEAD', subjectId: LEAD_1 });
    expect(first.status).toBe(201);
    expect(first.headers.etag).toBe('"0"'); // a new row starts at lock version 0, as everywhere in this codebase
    expect(first.body).toMatchObject({
      ownerUserId: RM1,
      status: 'PLANNED',
      plannedSlot: 1,
      subjectId: LEAD_1,
      latitude: null,
    });
    const second = await plan(rm1(), { visitDate: today(), subjectType: 'LEAD', subjectId: LEAD_2 });
    expect(second.body.plannedSlot).toBe(2);
    const later = await plan(rm1(), { visitDate: inDays(3), subjectType: 'LEAD', subjectId: LEAD_1 });
    expect(later.status).toBe(201);

    const day = await request(rm1()).get(`/v1/visit-plans?date=${today()}`);
    expect(day.status).toBe(200);
    expect(day.body.data.map((p: { subjectId: string }) => p.subjectId)).toEqual([LEAD_1, LEAD_2]);
    expect(day.body.meta.limit).toBeGreaterThan(0);
  });

  it('TEST-VIS-02 the same visit cannot be planned twice for a day, and a replay of the same request returns the same plan', async () => {
    const k = key();
    const body = { visitDate: inDays(5), subjectType: 'LEAD', subjectId: LEAD_3 };
    const one = await request(rm1()).post('/v1/visit-plans').set('Idempotency-Key', k).send(body);
    const again = await request(rm1()).post('/v1/visit-plans').set('Idempotency-Key', k).send(body);
    expect(one.status).toBe(201);
    expect(again.body.id).toBe(one.body.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const dup = await plan(rm1(), body);
    expect(dup.status).toBeGreaterThanOrEqual(400);
    expect(dup.body.error.code).toBe('INVALID_STATE');
  });

  it('TEST-VIS-03 a visit cannot be planned in the past or more than 60 days ahead', async () => {
    const past = await plan(rm1(), { visitDate: inDays(-1), subjectType: 'LEAD', subjectId: LEAD_3 });
    expect(past.status).toBe(422);
    const far = await plan(rm1(), { visitDate: inDays(90), subjectType: 'LEAD', subjectId: LEAD_3 });
    expect(far.status).toBe(422);
  });

  it('TEST-VIS-04 an unknown record, or one the RM’s grant does not cover, is not found; no activity.create is forbidden', async () => {
    const unknown = await plan(rm1(), {
      visitDate: today(),
      subjectType: 'LEAD',
      subjectId: 'lead_vis_nope',
    });
    expect(unknown.status).toBe(404);
    // OWN scope covers only the RM's own records: RM2 owns LEAD_6 and not LEAD_3.
    const ownScope = as(RM2, ['activity.create'], 'OWN');
    const notMine = await plan(ownScope, { visitDate: today(), subjectType: 'LEAD', subjectId: LEAD_3 });
    expect(notMine.status).toBe(404);
    const mine = await plan(ownScope, { visitDate: today(), subjectType: 'LEAD', subjectId: LEAD_6 });
    expect(mine.status).toBe(201);
    const noGrant = await plan(as(RM2, ['lead.read']), {
      visitDate: today(),
      subjectType: 'LEAD',
      subjectId: LEAD_6,
    });
    expect(noGrant.status).toBe(403);
  });

  it('TEST-VIS-05 an RM sees and changes only their own plans', async () => {
    const mine = await request(rm1()).get(`/v1/visit-plans?date=${today()}`);
    const planId = mine.body.data[0].id;
    // RM2 reading RM1's day is a manager's view, which RM2 lacks.
    const read = await request(rm2()).get(`/v1/visit-plans?date=${today()}&ownerUserId=${RM1}`);
    expect(read.status).toBe(403);
    // RM2's own day holds none of RM1's plans.
    const own = await request(rm2()).get(`/v1/visit-plans?date=${today()}`);
    expect(own.body.data.every((p: { ownerUserId: string }) => p.ownerUserId === RM2)).toBe(true);
    // Changing, visiting or missing RM1's plan from RM2 finds nothing.
    const patch = await request(rm2())
      .patch(`/v1/visit-plans/${planId}`)
      .set('If-Match', '"0"')
      .send({ status: 'CANCELLED' });
    expect(patch.status).toBe(404);
    expect((await visited(rm2(), planId, 0)).status).toBe(404);
    expect((await missed(rm2(), planId, 0)).status).toBe(404);
  });

  it('TEST-VIS-06 a plan can be reordered and cancelled while PLANNED, with a version check', async () => {
    const created = await plan(rm1(), { visitDate: inDays(7), subjectType: 'LEAD', subjectId: LEAD_4 });
    const id = created.body.id;
    const stale = await request(rm1())
      .patch(`/v1/visit-plans/${id}`)
      .set('If-Match', '"9"')
      .send({ plannedSlot: 4 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const moved = await request(rm1())
      .patch(`/v1/visit-plans/${id}`)
      .set('If-Match', '"0"')
      .send({ plannedSlot: 4 });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ plannedSlot: 4, lockVersion: 1 });
    const cancelled = await request(rm1())
      .patch(`/v1/visit-plans/${id}`)
      .set('If-Match', '"1"')
      .send({ status: 'CANCELLED' });
    expect(cancelled.body.status).toBe('CANCELLED');
    const again = await request(rm1())
      .patch(`/v1/visit-plans/${id}`)
      .set('If-Match', '"2"')
      .send({ plannedSlot: 1 });
    expect(again.body.error.code).toBe('INVALID_STATE');
    // A cancelled visit may be planned again for the same day.
    expect((await plan(rm1(), { visitDate: inDays(7), subjectType: 'LEAD', subjectId: LEAD_4 })).status).toBe(
      201,
    );
  });
});

describe('TEST-VIS marking a visit', () => {
  it('TEST-VIS-07 Mark visited records a VISIT activity and keeps the location only when the RM agreed to share it', async () => {
    const day = await request(rm1()).get(`/v1/visit-plans?date=${today()}`);
    const target = day.body.data.find((p: { subjectId: string }) => p.subjectId === LEAD_1);
    const done = await visited(rm1(), target.id, target.lockVersion, {
      note: 'Met the applicant and collected the documents',
      locationConsent: true,
      location: { latitude: 19.076, longitude: 72.8777, accuracyM: 12 },
    });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      status: 'DONE',
      latitude: 19.076,
      longitude: 72.8777,
      accuracyM: 12,
      lockVersion: 1,
    });
    expect(done.body.activityId).toBeTruthy();
    const activity = await q(`select kind, subject_type, subject_id from app.activity where id = $1`, [
      done.body.activityId,
    ]);
    expect(activity.rows[0]).toMatchObject({ kind: 'VISIT', subject_type: 'LEAD', subject_id: LEAD_1 });
    const row = await q(`select location_consent_at from app.visit_plan where id = $1`, [target.id]);
    expect(row.rows[0].location_consent_at).not.toBeNull();
    // A visit already done cannot be marked again.
    const twice = await visited(rm1(), target.id, 1);
    expect(twice.body.error.code).toBe('INVALID_STATE');
  });

  it('TEST-VIS-08 no location is stored without consent, and the audit event never carries coordinates', async () => {
    const day = await request(rm1()).get(`/v1/visit-plans?date=${today()}`);
    const target = day.body.data.find((p: { subjectId: string }) => p.subjectId === LEAD_2);
    // A client that sends a coordinate but no consent: the visit is recorded and the coordinate is dropped.
    const done = await visited(rm1(), target.id, target.lockVersion, {
      locationConsent: false,
      location: { latitude: 19.5, longitude: 73.1 },
    });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'DONE', latitude: null, longitude: null, accuracyM: null });
    const row = await q(
      `select latitude, longitude, accuracy_m, location_consent_at from app.visit_plan where id = $1`,
      [target.id],
    );
    expect(row.rows[0]).toEqual({
      latitude: null,
      longitude: null,
      accuracy_m: null,
      location_consent_at: null,
    });
    const audit = await q(`select after::text as after from app.audit_event where entity_id = $1`, [
      target.id,
    ]);
    expect(audit.rows.length).toBeGreaterThan(0);
    for (const r of audit.rows) expect(r.after).not.toMatch(/19\.5|73\.1|latitude|longitude/i);
  });

  it('TEST-VIS-09 the database itself refuses a coordinate without consent', async () => {
    const created = await plan(rm1(), { visitDate: inDays(2), subjectType: 'LEAD', subjectId: LEAD_5 });
    await expect(
      q(
        `update app.visit_plan set status = 'DONE', activity_id = 'act_x', visited_at = now(), latitude = 19.1, longitude = 72.9
          where id = $1`,
        [created.body.id],
      ),
    ).rejects.toThrow(/visit_plan_location_consent_check/);
  });

  it('TEST-VIS-10 a location needs both coordinates, within range', async () => {
    const created = await plan(rm1(), { visitDate: inDays(9), subjectType: 'LEAD', subjectId: LEAD_5 });
    const half = await visited(rm1(), created.body.id, 0, {
      locationConsent: true,
      location: { latitude: 19.1 },
    });
    expect(half.status).toBe(422);
    const out = await visited(rm1(), created.body.id, 0, {
      locationConsent: true,
      location: { latitude: 120, longitude: 10 },
    });
    expect(out.status).toBe(422);
  });

  it('TEST-VIS-11 a visit planned for a later day cannot be marked visited or missed yet', async () => {
    const created = await plan(rm1(), { visitDate: inDays(11), subjectType: 'LEAD', subjectId: LEAD_5 });
    const v = await visited(rm1(), created.body.id, 0);
    expect(v.body.error.code).toBe('INVALID_STATE');
    const m = await missed(rm1(), created.body.id, 0);
    expect(m.body.error.code).toBe('INVALID_STATE');
  });

  it('TEST-VIS-12 Mark missed needs a reason and raises exactly one follow-up task', async () => {
    const created = await plan(rm1(), { visitDate: today(), subjectType: 'LEAD', subjectId: LEAD_5 });
    const id = created.body.id;
    const noReason = await request(rm1())
      .post(`/v1/visit-plans/${id}/missed`)
      .set('If-Match', '"0"')
      .send({});
    expect(noReason.status).toBe(422);
    const ok = await missed(rm1(), id, 0);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      status: 'MISSED',
      missReason: 'The customer was not at home',
      lockVersion: 1,
    });
    const tasks = await q(
      `select owner_user_id, linked_type, linked_id, type from app.task where idempotency_key = $1`,
      [`visit-missed:${id}`],
    );
    expect(tasks.rows).toEqual([
      { owner_user_id: RM1, linked_type: 'LEAD', linked_id: LEAD_5, type: 'FOLLOW_UP' },
    ]);
    // A second attempt is refused and adds no second task.
    const again = await missed(rm1(), id, 1);
    expect(again.body.error.code).toBe('INVALID_STATE');
    const count = await q(`select count(*)::int as n from app.task where idempotency_key = $1`, [
      `visit-missed:${id}`,
    ]);
    expect(count.rows[0].n).toBe(1);
  });

  it('TEST-VIS-13 free text that looks like a PAN is refused', async () => {
    const created = await plan(rm1(), { visitDate: inDays(12), subjectType: 'LEAD', subjectId: LEAD_5 });
    const res = await missed(rm1(), created.body.id, 0, 'Customer gave ABCDE1234F at the door');
    expect(res.status).toBe(422);
  });
});

describe('TEST-VIS manager view and day end', () => {
  it('TEST-VIS-14 a manager sees planned against done for their team only', async () => {
    // RM2 (outside MGR's team) has a plan today from TEST-VIS-04.
    const res = await request(manager()).get(`/v1/visit-plans/summary?date=${today()}`);
    expect(res.status).toBe(200);
    const owners = res.body.data.map((r: { ownerUserId: string }) => r.ownerUserId);
    expect(owners).toContain(RM1);
    expect(owners).not.toContain(RM2);
    const row = res.body.data.find((r: { ownerUserId: string }) => r.ownerUserId === RM1);
    expect(row.done).toBe(2);
    expect(row.missed).toBe(1);
    expect(row.planned + row.done + row.missed + row.cancelled).toBe(3);
    // The manager reads a team member's day, and a person outside the team is not found.
    const team = await request(manager()).get(`/v1/visit-plans?date=${today()}&ownerUserId=${RM1}`);
    expect(team.status).toBe(200);
    expect(team.body.data.length).toBeGreaterThanOrEqual(3);
    const outside = await request(manager()).get(`/v1/visit-plans?date=${today()}&ownerUserId=${RM2}`);
    expect(outside.status).toBe(404);
    // An RM, with no attendance.manage, has no summary.
    expect((await request(rm1()).get(`/v1/visit-plans/summary?date=${today()}`)).status).toBe(403);
  });

  it('TEST-VIS-15 a tenant-wide manager sees every person', async () => {
    const res = await request(as(MGR, ['attendance.manage'], 'TENANT')).get(
      `/v1/visit-plans/summary?date=${today()}`,
    );
    const owners = res.body.data.map((r: { ownerUserId: string }) => r.ownerUserId);
    expect(owners).toEqual(expect.arrayContaining([RM1, RM2]));
  });

  it('TEST-VIS-16 the first plan for a date books one day-end job, and later plans for that date book no more', async () => {
    const date = inDays(20);
    await plan(rm1(), { visitDate: date, subjectType: 'LEAD', subjectId: LEAD_1 });
    await plan(rm1(), { visitDate: date, subjectType: 'LEAD', subjectId: LEAD_2 });
    await plan(rm2(), { visitDate: date, subjectType: 'LEAD', subjectId: LEAD_6 });
    const jobs = await q(
      `select run_at from app.job_queue where tenant_id = $1 and job_type = 'VISIT_DAY_END' and payload->>'date' = $2`,
      [env.A.tenantId, date],
    );
    expect(jobs.rows).toHaveLength(1);
    // Five past midnight India time after the date: 18:35 UTC that same date.
    expect(new Date(jobs.rows[0].run_at).toISOString()).toBe(`${date}T18:35:00.000Z`);
  });

  it('TEST-VIS-17 the day-end sweep marks unvisited plans MISSED, raises one task each, and does nothing the second time', async () => {
    const yesterday = inDays(-1);
    const old = (id: string, owner: string, lead: string, status = 'PLANNED') =>
      q(
        `insert into app.visit_plan (id, tenant_id, owner_user_id, branch_id, visit_date, subject_type, subject_id, planned_slot, status,
                                     miss_reason, created_by, updated_by)
         values ($1, $2, $3, $4, $5::date, 'LEAD', $6, 1, $7, $8, 'iso', 'iso')`,
        [
          id,
          env.A.tenantId,
          owner,
          env.A.branchId,
          yesterday,
          lead,
          status,
          status === 'MISSED' ? 'Marked by hand' : null,
        ],
      );
    await old('vpl_sweep_1', RM1, LEAD_1);
    await old('vpl_sweep_2', RM2, LEAD_6);
    await old('vpl_sweep_3', RM1, LEAD_2, 'MISSED'); // already missed by hand: not swept, no second task
    const runner = createTxRunner(env.db);
    const deps = createProductionDeps(runner);
    const ctx: RequestContext = {
      principal: {
        kind: 'SERVICE',
        id: 'SYSTEM:test',
        tenantId: env.A.tenantId,
        primaryBranchId: null,
        managedTeamMemberIds: [],
        queueIds: [],
        grants: [],
        authTime: null,
      },
      correlationId: 'vis-sweep-test',
      now: new Date(),
    };
    const handler = createVisitDayEndJobHandler(deps);
    await runner.withTenantTx(ctx, (tx) => handler(tx, env.A.tenantId, { date: yesterday }));
    await runner.withTenantTx(ctx, (tx) => handler(tx, env.A.tenantId, { date: yesterday }));

    const rows = await q(
      `select id, status, miss_reason, lock_version from app.visit_plan where id like 'vpl_sweep_%' order by id`,
    );
    expect(rows.rows.map((r) => [r.id, r.status])).toEqual([
      ['vpl_sweep_1', 'MISSED'],
      ['vpl_sweep_2', 'MISSED'],
      ['vpl_sweep_3', 'MISSED'],
    ]);
    expect(rows.rows[0].miss_reason).toBe('Not visited by the end of the day');
    expect(rows.rows[0].lock_version).toBe(1);
    expect(rows.rows[2].miss_reason).toBe('Marked by hand');
    const tasks = await q(
      `select idempotency_key, owner_user_id from app.task where idempotency_key like 'visit-missed:vpl_sweep_%' order by idempotency_key`,
    );
    expect(tasks.rows).toEqual([
      { idempotency_key: 'visit-missed:vpl_sweep_1', owner_user_id: RM1 },
      { idempotency_key: 'visit-missed:vpl_sweep_2', owner_user_id: RM2 },
    ]);
  });

  it('TEST-VIS-18 a sweep that runs late still leaves today’s plans alone', async () => {
    const runner = createTxRunner(env.db);
    const deps = createProductionDeps(runner);
    const ctx = {
      principal: {
        kind: 'SERVICE' as const,
        id: 'SYSTEM:test',
        tenantId: env.A.tenantId,
        primaryBranchId: null,
        managedTeamMemberIds: [],
        queueIds: [],
        grants: [],
        authTime: null,
      },
      correlationId: 'vis-sweep-test-2',
      now: new Date(),
    };
    const before = await q(
      `select count(*)::int as n from app.visit_plan where status = 'PLANNED' and visit_date >= $1::date`,
      [today()],
    );
    await runner.withTenantTx(ctx, (tx) =>
      createVisitDayEndJobHandler(deps)(tx, env.A.tenantId, { date: inDays(-1) }),
    );
    const after = await q(
      `select count(*)::int as n from app.visit_plan where status = 'PLANNED' and visit_date >= $1::date`,
      [today()],
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});
