// F-04 staff incentives against a real database (migration 0180), with the production wiring. Synthetic data only.
// Workflow: two RMs held the role last month → plans pay on leads (fixed slabs) and on disbursement (a rate, capped) → the finance user
// prepares last month → a line is adjusted → the preparer cannot approve it (SOD-04) → the draft is cancelled and prepared again → another
// user approves it → the payroll CSV is downloaded → each RM sees their own lines.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncentiveRunDetail, PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const ROLE_CODE = 'ROLE-INCENTIVE-RM';
const FINANCE: PermissionCode[] = ['incentive.read', 'incentive.manage', 'incentive.approve', 'export.run'];
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

// The month before this one, in UTC: the latest month that can be prepared.
const now = new Date();
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const PERIOD = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
const before = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 1, 1));
const PERIOD_BEFORE = `${before.getUTCFullYear()}-${String(before.getUTCMonth() + 1).padStart(2, '0')}`;
const THIS_MONTH = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
const MID = `${PERIOD}-15`;

const asUser = (i: 0 | 1, codes: PermissionCode[] = FINANCE) => env.appAs(env.A, codes, i);
let n = 0;
const idem = () => `idem-inc-${++n}-${Date.now()}`;

async function seed() {
  const a = env.A;
  const q = (text: string, params: unknown[] = []) => env.admin.query(text, params);
  const [rm1, rm2] = a.userIds;
  await q(
    `insert into app.role (id, tenant_id, code, name, created_by) values ('rol_inc_rm', $1, $2, 'Incentive RM', 'iso')`,
    [a.tenantId, ROLE_CODE],
  );
  for (const [i, u] of [rm1, rm2].entries()) {
    await q(
      `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, effective_range, created_by)
       values ($1, $2, $3, 'rol_inc_rm', 'OWN', '{}', tstzrange('2020-01-01', null, '[)'), 'iso')`,
      [`ura_inc_${i}`, a.tenantId, u],
    );
  }
  // A role in tenant B with the same code: its holder must never appear in tenant A's run.
  await q(
    `insert into app.role (id, tenant_id, code, name, created_by) values ('rol_inc_rm_b', $1, $2, 'Incentive RM', 'iso')`,
    [env.B.tenantId, ROLE_CODE],
  );
  await q(
    `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, effective_range, created_by)
     values ('ura_inc_b', $1, $2, 'rol_inc_rm_b', 'OWN', '{}', tstzrange('2020-01-01', null, '[)'), 'iso')`,
    [env.B.tenantId, env.B.userIds[0]],
  );

  await q(`set session_replication_role = replica`);
  // Leads: rm1 owns three created last month and one this month (not counted); rm2 owns one last month.
  const lead = (id: string, owner: string, created: string, k: number) =>
    q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, state,
                             owner_user_id, created_at, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, 'PL', 'REFERRAL', 'NEW', $7, $8, 'iso', 'iso')`,
      [
        id,
        a.tenantId,
        a.branchId,
        `Synthetic Lead ${k}`,
        `+9198765090${String(k).padStart(2, '0')}`,
        h(`inc${k}`),
        owner,
        created,
      ],
    );
  await lead('lead_inc_1', rm1, `${PERIOD}-02T05:00:00Z`, 1);
  await lead('lead_inc_2', rm1, `${PERIOD}-10T05:00:00Z`, 2);
  await lead('lead_inc_3', rm1, `${MID}T05:00:00Z`, 3);
  await lead('lead_inc_4', rm1, now.toISOString(), 4);
  await lead('lead_inc_5', rm2, `${MID}T05:00:00Z`, 5);

  // Disbursement: rm1's application, sanctioned and disbursed Rs 12,00,000 last month.
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id, requested_amount,
                                       applicant_type, status, sales_owner_id, created_at, created_by, updated_by)
     values ('app_inc_1', $1, $2, 'cust_inc_1', 'PL', 'prv_inc_0', 1200000, 'SALARIED', 'DISBURSED', $3, $4, $3, $3)`,
    [a.tenantId, a.branchId, rm1, `${PERIOD}-01T05:00:00Z`],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status,
                                  submission_channel, submitted_at, last_status_at, created_by, updated_by)
     values ('lc_inc_1', $1, 'app_inc_1', 'lnd_inc', 'prv_inc_0', 'emp_inc', 1, 'DISBURSED', 'PORTAL', $2, $2, $3, $3)`,
    [a.tenantId, `${PERIOD}-03T05:00:00Z`, rm1],
  );
  await q(
    `insert into app.sanction (id, tenant_id, lender_case_id, version, amount, tenure_months, rate_value, rate_type, sanction_date,
                               valid_until, created_by, updated_by)
     values ('san_inc_1', $1, 'lc_inc_1', 1, 1200000, 36, 12.5, 'FIXED', $2, '2099-12-31', $3, $3)`,
    [a.tenantId, `${PERIOD}-05`, rm1],
  );
  await q(
    `insert into app.disbursement_tranche (id, tenant_id, sanction_id, tranche_no, amount, disbursed_on, status, recorded_by,
                                           created_by, updated_by)
     values ('dtr_inc_1', $1, 'san_inc_1', 1, 1200000, $2, 'RECORDED', $3, $3, $3)`,
    [a.tenantId, MID, rm1],
  );

  // Approved targets for last month: rm1 3 leads and Rs 10,00,000; rm2 2 leads and no disbursement target.
  const target = (id: string, user: string, metric: string, value: string, unit: string) =>
    q(
      `insert into app.target (id, tenant_id, period, dimension_type, dimension_id, metric_code, target_value, unit, status,
                               created_by, updated_by, approved_by, approved_at)
       values ($1, $2, $3, 'USER', $4, $5, $6, $7, 'APPROVED', $8, $8, $9, now())`,
      [id, a.tenantId, PERIOD, user, metric, value, unit, rm2, rm1],
    );
  await target('tgt_inc_1', rm1, 'LEAD_COUNT', '3', 'COUNT');
  await target('tgt_inc_2', rm1, 'DISBURSEMENT_AMOUNT', '1000000.00', 'INR');
  await target('tgt_inc_3', rm2, 'LEAD_COUNT', '2', 'COUNT');
  await q(`set session_replication_role = origin`);
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seed();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const LEAD_PLAN = {
  name: 'RM leads',
  roleCode: ROLE_CODE,
  metricCode: 'LEAD_COUNT',
  slabs: [
    { minAchievementPct: 80, fixedAmount: '2000.00' },
    { minAchievementPct: 100, fixedAmount: '5000.00' },
  ],
  effectiveFrom: PERIOD,
};
const DISB_PLAN = {
  name: 'RM disbursement',
  roleCode: ROLE_CODE,
  metricCode: 'DISBURSEMENT_AMOUNT',
  slabs: [{ minAchievementPct: 100, rateBps: 50 }],
  capAmount: '4000.00',
  effectiveFrom: PERIOD,
};

describe('F-04 staff incentives (TEST-INC-INT)', () => {
  let first: IncentiveRunDetail;
  let run: IncentiveRunDetail;

  it('TEST-INC-INT-01 migration 0180 verify passes on the migrated database', async () => {
    const verify = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../tools/sql/0180/verify.sql'),
      'utf8',
    );
    const res = (await env.admin.query(verify)) as unknown as
      | { rows: { check_name: string; result: string }[] }[]
      | { rows: { check_name: string; result: string }[] };
    const rows = Array.isArray(res) ? res[res.length - 1]!.rows : res.rows;
    expect(rows.length).toBe(7);
    for (const r of rows) expect(r.result, r.check_name).toBe('PASS');
  });

  it('TEST-INC-INT-02 plans are created, and a second active plan for the same role, metric and months is refused', async () => {
    const lead = await request(asUser(0))
      .post('/v1/staff-incentives/plans')
      .set('Idempotency-Key', idem())
      .send(LEAD_PLAN);
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    expect(lead.body.id).toMatch(/^sip_/);
    expect(lead.headers.etag).toBe('"0"');
    const clash = await request(asUser(0))
      .post('/v1/staff-incentives/plans')
      .set('Idempotency-Key', idem())
      .send({ ...LEAD_PLAN, name: 'Another leads plan' });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('EFFECTIVE_OVERLAP');
    const disb = await request(asUser(0))
      .post('/v1/staff-incentives/plans')
      .set('Idempotency-Key', idem())
      .send(DISB_PLAN);
    expect(disb.status, JSON.stringify(disb.body)).toBe(201);
    const list = await request(asUser(0)).get('/v1/staff-incentives/plans');
    expect(list.body.data).toHaveLength(2);
  });

  it('TEST-INC-INT-03 the current month, a month without a plan, and a reader without incentive.manage are refused', async () => {
    const current = await request(asUser(0))
      .post('/v1/staff-incentives/runs')
      .set('Idempotency-Key', idem())
      .send({ period: THIS_MONTH });
    expect(current.status).toBe(422);
    expect(current.body.error.details[0].issue).toBe('MONTH_NOT_OVER');
    const noPlan = await request(asUser(0))
      .post('/v1/staff-incentives/runs')
      .set('Idempotency-Key', idem())
      .send({ period: PERIOD_BEFORE });
    expect(noPlan.status).toBe(422);
    expect(noPlan.body.error.details[0].issue).toBe('NO_ACTIVE_PLAN');
    const reader = await request(asUser(0, ['incentive.read']))
      .post('/v1/staff-incentives/runs')
      .set('Idempotency-Key', idem())
      .send({ period: PERIOD });
    expect(reader.status).toBe(403);
  });

  it('TEST-INC-INT-04 preparing last month works out one line per plan and role holder, from targets and actuals', async () => {
    const res = await request(asUser(0))
      .post('/v1/staff-incentives/runs')
      .set('Idempotency-Key', idem())
      .send({ period: PERIOD });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    first = res.body;
    expect(first).toMatchObject({
      period: PERIOD,
      status: 'DRAFT',
      lineCount: 4,
      totalAmount: '9000.00',
      preparedBy: env.A.userIds[0],
    });
    const line = (u: number, metric: string) =>
      first.lines.find((l) => l.userId === env.A.userIds[u] && l.metricCode === metric)!;
    expect(line(0, 'LEAD_COUNT')).toMatchObject({
      targetValue: '3',
      actualValue: '3',
      achievementPct: '100.00',
      outcome: 'EARNED',
      finalAmount: '5000.00',
    });
    expect(line(1, 'LEAD_COUNT')).toMatchObject({
      actualValue: '1',
      achievementPct: '50.00',
      outcome: 'BELOW_SLAB',
      finalAmount: '0.00',
    });
    // 0.5% of Rs 12,00,000 is Rs 6,000, capped at Rs 4,000.
    expect(line(0, 'DISBURSEMENT_AMOUNT')).toMatchObject({
      targetValue: '1000000.00',
      actualValue: '1200000.00',
      achievementPct: '120.00',
      outcome: 'CAPPED',
      finalAmount: '4000.00',
    });
    expect(line(1, 'DISBURSEMENT_AMOUNT')).toMatchObject({
      targetValue: null,
      outcome: 'NO_TARGET',
      finalAmount: '0.00',
    });
    expect(first.lines.some((l) => l.userId === env.B.userIds[0])).toBe(false);

    const again = await request(asUser(0))
      .post('/v1/staff-incentives/runs')
      .set('Idempotency-Key', idem())
      .send({ period: PERIOD });
    expect(again.status).toBe(409);
    expect(again.body.error.details[0].issue).toBe('RUN_EXISTS');

    const events = await env.admin.query(
      `select payload from app.outbox_event where event_type = 'staff_incentive.run_prepared' and subject_id = $1`,
      [first.id],
    );
    expect(events.rows).toHaveLength(1);
    expect(Object.keys(events.rows[0].payload).sort()).toEqual([
      'lineCount',
      'period',
      'runId',
      'status',
      'totalAmount',
    ]);
  });

  it('TEST-INC-INT-05 a line is adjusted with a reason; below zero is refused; the run total follows', async () => {
    const target = first.lines.find((l) => l.userId === env.A.userIds[1] && l.metricCode === 'LEAD_COUNT')!;
    const below = await request(asUser(0))
      .patch(`/v1/staff-incentives/lines/${target.id}`)
      .set('If-Match', `"${target.lockVersion}"`)
      .send({ adjustmentAmount: '-1.00', reason: 'Synthetic correction' });
    expect(below.status).toBe(422);
    const ok = await request(asUser(0))
      .patch(`/v1/staff-incentives/lines/${target.id}`)
      .set('If-Match', `"${target.lockVersion}"`)
      .send({ adjustmentAmount: '500.00', reason: 'Joined mid-month' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({
      adjustmentAmount: '500.00',
      adjustmentReason: 'Joined mid-month',
      finalAmount: '500.00',
    });
    const stale = await request(asUser(0))
      .patch(`/v1/staff-incentives/lines/${target.id}`)
      .set('If-Match', `"${target.lockVersion}"`)
      .send({ adjustmentAmount: '0.00' });
    expect(stale.status).toBe(409);
    const detail = await request(asUser(0)).get(`/v1/staff-incentives/runs/${first.id}`);
    expect(detail.body.totalAmount).toBe('9500.00');
    first = detail.body;
  });

  it('TEST-INC-INT-06 the preparer cannot approve (SOD-04); a draft has no payroll file; a cancelled month is prepared again', async () => {
    const self = await request(asUser(0))
      .post(`/v1/staff-incentives/runs/${first.id}/approval`)
      .set('If-Match', `"${first.lockVersion}"`);
    expect(self.status).toBe(403);
    expect(self.body.error.code).toBe('SOD_VIOLATION');
    const file = await request(asUser(1)).get(`/v1/staff-incentives/runs/${first.id}/payroll-file`);
    expect(file.status).toBe(409);
    const noReason = await request(asUser(0))
      .post(`/v1/staff-incentives/runs/${first.id}/cancellation`)
      .set('If-Match', `"${first.lockVersion}"`)
      .send({});
    expect(noReason.status).toBe(422);
    const cancel = await request(asUser(0))
      .post(`/v1/staff-incentives/runs/${first.id}/cancellation`)
      .set('If-Match', `"${first.lockVersion}"`)
      .send({ reason: 'Targets were revised' });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect(cancel.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Targets were revised' });

    const res = await request(asUser(0))
      .post('/v1/staff-incentives/runs')
      .set('Idempotency-Key', idem())
      .send({ period: PERIOD });
    expect(res.status).toBe(201);
    run = res.body;
    expect(run.id).not.toBe(first.id);
    expect(run.totalAmount).toBe('9000.00');
    const list = await request(asUser(0)).get('/v1/staff-incentives/runs');
    expect(list.body.data.map((r: { status: string }) => r.status).sort()).toEqual(['CANCELLED', 'DRAFT']);
  });

  it('TEST-INC-INT-07 another user approves; the database refuses a self-approval written directly', async () => {
    const ok = await request(asUser(1))
      .post(`/v1/staff-incentives/runs/${run.id}/approval`)
      .set('If-Match', `"${run.lockVersion}"`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', approvedBy: env.A.userIds[1] });
    run = ok.body;
    const again = await request(asUser(1))
      .post(`/v1/staff-incentives/runs/${run.id}/approval`)
      .set('If-Match', `"${run.lockVersion}"`);
    expect(again.status).toBe(409);
    await expect(
      env.admin.query(`update app.staff_incentive_run set approved_by = prepared_by where id = $1`, [run.id]),
    ).rejects.toThrow(/staff_incentive_run_sod_check/);
    const audit = await env.admin.query(
      `select action from app.audit_event where entity_id in ($1, $2) order by occurred_at`,
      [first.id, run.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'staff_incentive.run_prepared',
        'staff_incentive.line_adjusted',
        'staff_incentive.run_cancelled',
        'staff_incentive.run_approved',
      ]),
    );
  });

  it('TEST-INC-INT-08 the payroll file of an approved month is a CSV with every line, and needs export.run', async () => {
    const noExport = await request(asUser(1, ['incentive.approve'])).get(
      `/v1/staff-incentives/runs/${run.id}/payroll-file`,
    );
    expect(noExport.status).toBe(403);
    const res = await request(asUser(1)).get(`/v1/staff-incentives/runs/${run.id}/payroll-file`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toContain(`staff-incentives-${PERIOD}.csv`);
    const rows = res.text.trim().split('\r\n');
    expect(rows[0]).toBe(
      'period,user_id,employee_name,branch_id,plan,metric,target,actual,achievement_pct,calculated_amount,adjustment_amount,adjustment_reason,final_amount',
    );
    expect(rows).toHaveLength(5);
    expect(res.text).toContain('"4000.00"');
    const exported = await env.admin.query(`select exported_at from app.staff_incentive_run where id = $1`, [
      run.id,
    ]);
    expect(exported.rows[0].exported_at).not.toBeNull();
  });

  it('TEST-INC-INT-09 each user sees only their own lines of approved months; a branch reader sees only its branch', async () => {
    const mine = await request(asUser(0, [])).get('/v1/staff-incentives/me');
    expect(mine.status).toBe(200);
    expect(mine.body.data).toHaveLength(2);
    expect(mine.body.data.map((d: { finalAmount: string }) => d.finalAmount).sort()).toEqual([
      '4000.00',
      '5000.00',
    ]);
    const theirs = await request(asUser(1, [])).get('/v1/staff-incentives/me');
    expect(theirs.body.data.map((d: { outcome: string }) => d.outcome).sort()).toEqual([
      'BELOW_SLAB',
      'NO_TARGET',
    ]);

    const otherBranch = createApp({
      deps: env.deps,
      corsAllowedOrigins: [],
      auth: fakeAuth(
        testPrincipal({
          id: 'usr_iso_other',
          tenantId: env.A.tenantId,
          primaryBranchId: 'br_iso_elsewhere',
          grants: [{ code: 'incentive.read', scope: 'BRANCH', branchIds: ['br_iso_elsewhere'] }],
        }),
      ),
    });
    const scoped = await request(otherBranch).get(`/v1/staff-incentives/runs/${run.id}`);
    expect(scoped.status).toBe(200);
    expect(scoped.body.lines).toHaveLength(0);
    const sameBranch = createApp({
      deps: env.deps,
      corsAllowedOrigins: [],
      auth: fakeAuth(
        testPrincipal({
          id: 'usr_iso_bm',
          tenantId: env.A.tenantId,
          primaryBranchId: env.A.branchId,
          grants: [{ code: 'incentive.read', scope: 'BRANCH', branchIds: [env.A.branchId] }],
        }),
      ),
    });
    const branch = await request(sameBranch).get(`/v1/staff-incentives/runs/${run.id}`);
    expect(branch.body.lines).toHaveLength(4);
  });

  it('TEST-INC-INT-10 a plan is retired and its months can then be taken by a new plan', async () => {
    const list = await request(asUser(0)).get('/v1/staff-incentives/plans?status=ACTIVE');
    const lead = list.body.data.find((p: { metricCode: string }) => p.metricCode === 'LEAD_COUNT');
    const retire = await request(asUser(0))
      .put(`/v1/staff-incentives/plans/${lead.id}`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .send({ status: 'RETIRED' });
    expect(retire.status, JSON.stringify(retire.body)).toBe(200);
    expect(retire.body.status).toBe('RETIRED');
    const replacement = await request(asUser(0))
      .post('/v1/staff-incentives/plans')
      .set('Idempotency-Key', idem())
      .send({ ...LEAD_PLAN, name: 'RM leads v2' });
    expect(replacement.status).toBe(201);
  });
});
