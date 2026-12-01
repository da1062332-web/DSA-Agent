// P2-05 DSA dashboards against a real database (owner: Dipanshu). A throwaway PostgreSQL 16 container with every migration applied,
// connected as dsa_api with the production dependencies. One seeded month (November 2026, against October): two branches, two lenders,
// leads, lender cases with their status history, commission calculations and lender statement lines, some matched. Each figure is
// checked against a direct SQL query over the same rows, and the turnaround against working days counted by hand. Synthetic data only.
import type { PermissionCode, Principal } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const P = 'period=2026-11';
const S = {
  branch2: 'br_dsa_pune',
  user2: 'usr_dsa_pune',
  l1: 'lnd_dsa_alpha',
  l2: 'lnd_dsa_beta',
  c1: 'lcs_dsa_c1',
  c2: 'lcs_dsa_c2',
  c3: 'lcs_dsa_c3',
};
const ist = (local: string) => `${local}+05:30`;
const owner = () => env.appAs(env.A, ['report.read']);
const branchManager = (codes: PermissionCode[] = ['report.read']) =>
  createApp({
    deps: env.deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: S.user2,
        tenantId: env.A.tenantId,
        primaryBranchId: S.branch2,
        grants: codes.map((code) => ({ code, scope: 'BRANCH' as const, branchIds: [S.branch2] })),
      }) as Principal,
    ),
  });
const get = (app: ReturnType<typeof createApp>, path: string) => request(app).get(path);
const one = async (text: string, values: unknown[] = []) => (await env.admin.query(text, values)).rows[0];

beforeAll(async () => {
  env = await startIsolationEnv();
  const t = env.A;
  const [u0, u1] = t.userIds;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.branch (id, tenant_id, organisation_id, code, name, pincode, created_by, updated_by)
     values ($1, $2, $3, 'PUNE', 'Pune', '411001', 'iso', 'iso')`,
    [S.branch2, t.tenantId, t.orgId],
  );
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $2, 'sub-dsa-pune', 'pune.rm@dsa-dash.example.com', 'Pune RM', $3, 'iso', 'iso')`,
    [S.user2, t.tenantId, S.branch2],
  );
  const versions: Record<string, { v: string; e: string }> = {};
  for (const [id, name] of [
    [S.l1, 'Alpha Bank'],
    [S.l2, 'Beta Bank'],
  ] as const) {
    const prd = `prd_${id}`;
    versions[id] = { v: `prv_${id}`, e: `emp_${id}` };
    await q(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, $3, 'BANK', 'iso', 'iso')`,
      [id, t.tenantId, name],
    );
    await q(
      `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
       values ($1, $2, $3, 'PL', 'PL', '{SALARIED}', false, 'iso', 'iso')`,
      [prd, t.tenantId, id],
    );
    await q(
      `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                             tenure_min_months, tenure_max_months, created_by)
       values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, 'iso')`,
      [versions[id]!.v, t.tenantId, prd],
    );
    await q(
      `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status,
                                    created_by, updated_by)
       values ($1, $2, $3, $4, $5, daterange('2026-01-01', '2027-12-31'), '{PL}', 'ACTIVE', 'iso', 'iso')`,
      [versions[id]!.e, t.tenantId, t.orgId, id, `DSA-${name.slice(0, 4).toUpperCase()}`],
    );
  }
  const lead = (id: string, branch: string, ownerId: string, created: string, state = 'NEW') =>
    q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, state,
                             owner_user_id, created_at, created_by, updated_by)
       values ($1, $2, $3, 'Synthetic Lead', '+919800000001', decode(md5($1), 'hex'), 'PL', 'WALK_IN', $4, $5, $6, 'iso', 'iso')`,
      [id, t.tenantId, branch, state, ownerId, ist(created)],
    );
  await lead('lead_dsa_x', t.branchId, u0, '2026-11-02T10:00:00');
  await lead('lead_dsa_y', S.branch2, S.user2, '2026-11-03T10:00:00');
  await lead('lead_dsa_z', t.branchId, u1, '2026-10-05T10:00:00');
  await lead('lead_dsa_dup', t.branchId, u0, '2026-11-04T10:00:00', 'MERGED');
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ('cust_dsa', $1, 'INDIVIDUAL', 'Synthetic Customer', $2, 'iso', 'iso')`,
    [t.tenantId, t.branchId],
  );
  const app = (id: string, branch: string, ownerId: string, leadId: string | null) =>
    q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, requested_amount,
                                         tenure_months, applicant_type, status, sales_owner_id, created_by, updated_by)
       values ($1, $2, $3, 'cust_dsa', $4, 'PL', 500000.00, 36, 'SALARIED', 'DRAFT', $5, 'iso', 'iso')`,
      [id, t.tenantId, branch, leadId, ownerId],
    );
  await app('app_dsa_x', t.branchId, u0, 'lead_dsa_x');
  await app('app_dsa_y', S.branch2, S.user2, 'lead_dsa_y');
  await app('app_dsa_z', t.branchId, u1, null);
  const lc = (id: string, appId: string, lender: string, status: string, submitted: string) =>
    q(
      `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status,
                                    submitted_at, submission_channel, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, 1, $7, $8, 'PORTAL', 'iso', 'iso')`,
      [id, t.tenantId, appId, lender, versions[lender]!.v, versions[lender]!.e, status, ist(submitted)],
    );
  // c1 Alpha: login Fri 6 Nov, sanction Mon 9 Nov, disbursal Mon 16 Nov (and a later repeat sanction, which must not count again).
  await lc(S.c1, 'app_dsa_x', S.l1, 'DISBURSED', '2026-11-06T11:00:00');
  // c2 Beta (Pune): login Thu 12 Nov, sanction Mon 16 Nov. Sat 14 Nov is the 2nd Saturday.
  await lc(S.c2, 'app_dsa_y', S.l2, 'SANCTIONED', '2026-11-12T11:00:00');
  // c3 Alpha: login Tue 20 Oct (last month), sanction Tue 3 Nov.
  await lc(S.c3, 'app_dsa_z', S.l1, 'SANCTIONED', '2026-10-20T11:00:00');
  const hist = (caseId: string, to: string, at: string) =>
    q(
      `insert into app.lender_case_status_history (id, tenant_id, lender_case_id, to_status, status_source, actor, occurred_at)
       values ($1, $2, $3, $4, 'MANUAL', 'iso', $5)`,
      [`lch_${caseId}_${to}_${at.slice(0, 10)}`, t.tenantId, caseId, to, ist(at)],
    );
  await hist(S.c1, 'SUBMITTED', '2026-11-06T11:00:00');
  await hist(S.c1, 'SANCTIONED', '2026-11-09T12:00:00');
  await hist(S.c1, 'DISBURSED', '2026-11-16T12:00:00');
  await hist(S.c1, 'SANCTIONED', '2026-12-01T12:00:00');
  await hist(S.c2, 'SUBMITTED', '2026-11-12T11:00:00');
  await hist(S.c2, 'SANCTIONED', '2026-11-16T15:00:00');
  await hist(S.c3, 'SUBMITTED', '2026-10-20T11:00:00');
  await hist(S.c3, 'SANCTIONED', '2026-11-03T12:00:00');
  const calc = (id: string, lender: string, appId: string, date: string, gross: string, status = 'EARNED') =>
    q(
      `insert into app.commission_calculation (id, tenant_id, lender_id, tranche_id, application_id, event_date, basis_amount, rate,
                                               gross_amount, status, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, 1000000.00, 0.01, $7, $8, 'iso', 'iso')`,
      [id, t.tenantId, lender, `trn_${id}`, appId, date, gross, status],
    );
  await calc('cc_dsa_1', S.l1, 'app_dsa_x', '2026-11-20', '50000.00');
  await calc('cc_dsa_2', S.l2, 'app_dsa_y', '2026-11-25', '30000.00');
  await calc('cc_dsa_rev', S.l1, 'app_dsa_x', '2026-11-21', '10000.00', 'REVERSED');
  await calc('cc_dsa_oct', S.l1, 'app_dsa_z', '2026-10-15', '20000.00');
  for (const [st, lender] of [
    ['lst_dsa_1', S.l1],
    ['lst_dsa_2', S.l2],
  ] as const) {
    await q(
      `insert into app.lender_statement (id, tenant_id, lender_id, period, source_file_key, import_batch_id, file_sha256, created_by)
       values ($1, $2, $3, '2026-11', 'synthetic.csv', 'imp_dsa', md5($1), 'iso')`,
      [st, t.tenantId, lender],
    );
  }
  const line = (id: string, st: string, amount: string, paid: string) =>
    q(
      `insert into app.lender_statement_line (id, tenant_id, statement_id, loan_account_hash, customer_name_masked, disbursed_amount,
                                              commission_amount, paid_on)
       values ($1, $2, $3, md5($1), 'S****', 500000.00, $4, $5)`,
      [id, t.tenantId, st, amount, paid],
    );
  await line('lsl_dsa_1', 'lst_dsa_1', '42000.00', '2026-11-28');
  await line('lsl_dsa_2', 'lst_dsa_2', '5000.00', '2026-11-29');
  await q(
    `insert into app.reconciliation_match (id, tenant_id, statement_line_id, calculation_id, match_type, matched_amount, created_by)
     values ('rm_dsa_1', $1, 'lsl_dsa_1', 'cc_dsa_1', 'PARTIAL', 42000.00, 'iso')`,
    [t.tenantId],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const counts = (rows: { lenderId: string; current: object }[], id: string) =>
  rows.find((r) => r.lenderId === id)?.current;

describe('P2-05 DSA dashboards against PostgreSQL', () => {
  it('TEST-DSA-INT-001 the funnel equals direct SQL: leads, first-time logins, sanctions and disbursals per lender, this month and last', async () => {
    const res = await get(owner(), `/v1/reporting/lender-funnel?${P}`);
    expect(res.status).toBe(200);
    const tid = env.A.tenantId;
    const sqlLeads = await one(
      `select count(*)::int n from app.lead where tenant_id = $1 and state <> 'MERGED'
        and created_at >= '2026-11-01T00:00:00+05:30' and created_at < '2026-12-01T00:00:00+05:30'`,
      [tid],
    );
    const sqlSanctioned = await one(
      `select count(*)::int n from (select lender_case_id, min(occurred_at) at from app.lender_case_status_history
                                     where tenant_id = $1 and to_status = 'SANCTIONED' group by 1) h
        where h.at >= '2026-11-01T00:00:00+05:30' and h.at < '2026-12-01T00:00:00+05:30'`,
      [tid],
    );
    expect(res.body.totals.current).toEqual({
      leads: sqlLeads.n,
      logins: 2,
      sanctioned: sqlSanctioned.n,
      disbursed: 1,
    });
    expect(res.body.totals.current).toEqual({ leads: 2, logins: 2, sanctioned: 3, disbursed: 1 });
    expect(res.body.totals.previous).toEqual({ leads: 1, logins: 1, sanctioned: 0, disbursed: 0 });
    expect(counts(res.body.lenders, S.l1)).toEqual({ logins: 1, sanctioned: 2, disbursed: 1 });
    expect(counts(res.body.lenders, S.l2)).toEqual({ logins: 1, sanctioned: 1, disbursed: 0 });
    const alpha = res.body.lenders.find((r: { lenderId: string }) => r.lenderId === S.l1);
    expect(alpha.previous).toEqual({ logins: 1, sanctioned: 0, disbursed: 0 });
    expect(alpha.loginToSanctionPct).toBe(200);
    expect(res.body.scope).toEqual({ level: 'ORGANISATION', branchId: null, userId: null });
  });

  it('TEST-DSA-INT-002 commission earned against received equals direct SQL; reversed rows are left out; unmatched money is named', async () => {
    const res = await get(owner(), `/v1/reporting/commission-gap?${P}`);
    expect(res.status).toBe(200);
    const tid = env.A.tenantId;
    const earned = await one(
      `select sum(gross_amount)::text s from app.commission_calculation where tenant_id = $1 and calc_kind = 'EARNED'
        and status not in ('REVERSED','SUPERSEDED') and event_date >= '2026-11-01' and event_date < '2026-12-01'`,
      [tid],
    );
    const received = await one(
      `select sum(commission_amount)::text s from app.lender_statement_line where tenant_id = $1
        and paid_on >= '2026-11-01' and paid_on < '2026-12-01'`,
      [tid],
    );
    expect(res.body.totals.earned.amount).toBe(earned.s);
    expect(res.body.totals.received.amount).toBe(received.s);
    expect(res.body.totals).toMatchObject({
      earned: { amount: '80000.00' },
      received: { amount: '47000.00' },
      shortfall: { amount: '33000.00' },
      excess: { amount: '0.00' },
    });
    expect(res.body.unmatchedReceived).toEqual({ amount: '5000.00', currency: 'INR' });
    const beta = res.body.lenders.find((r: { lenderId: string }) => r.lenderId === S.l2);
    expect(beta).toMatchObject({
      lenderName: 'Beta Bank',
      earned: { amount: '30000.00' },
      received: { amount: '5000.00' },
    });
    expect(res.body.months).toHaveLength(6);
    expect(res.body.months[4]).toEqual({
      period: '2026-10',
      earned: { amount: '20000.00', currency: 'INR' },
      received: { amount: '0.00', currency: 'INR' },
    });
  });

  it('TEST-DSA-INT-003 turnaround counts working days: Sundays, the 2nd Saturday and a tenant holiday are left out', async () => {
    const res = await get(owner(), `/v1/reporting/turnaround?${P}`);
    expect(res.status).toBe(200);
    expect(res.body.calendar.source).toBe('DEFAULT');
    const stage = (s: string) => res.body.stages.find((x: { stage: string }) => x.stage === s);
    // Lead → login for logins in November: c1 lead Mon 2 Nov → Fri 6 Nov = 4; c2 lead Tue 3 Nov → Thu 12 Nov = 8 (Sat 7 works,
    // Sun 8 off). c3 has no lead and logged in in October.
    expect(stage('LEAD_TO_LOGIN')).toMatchObject({ count: 2, averageWorkingDays: 6 });
    // Login → sanction ending in November: c1 Fri 6 → Mon 9 = 2 (Sat 7 is the 1st Saturday, it works); c2 Thu 12 → Mon 16 = 2
    // (Sat 14 is the 2nd Saturday); c3 Tue 20 Oct → Tue 3 Nov = 11 (Sat 24 Oct is the 4th Saturday, Sat 31 Oct the 5th works).
    const l2s = stage('LOGIN_TO_SANCTION');
    expect(l2s.count).toBe(3);
    expect(l2s.averageWorkingDays).toBe(5);
    expect(l2s.lenders.find((l: { lenderId: string }) => l.lenderId === S.l2)).toMatchObject({
      count: 1,
      averageWorkingDays: 2,
    });
    // Sanction → disbursal: c1 Mon 9 → Mon 16 = 5 (Sat 14 off).
    expect(stage('SANCTION_TO_DISBURSAL')).toMatchObject({ count: 1, averageWorkingDays: 5 });

    // A tenant calendar with Friday 13 November as a holiday: c2 drops to 1 working day.
    await env.admin.query(
      `insert into app.business_calendar (id, tenant_id, name, weekly_hours, holidays, created_by, updated_by)
       values ('cal_dsa_test01', $1, 'Branch week', $2::jsonb, '{2026-11-13,2026-11-14}', 'iso', 'iso')`,
      [
        env.A.tenantId,
        JSON.stringify(
          Object.fromEntries(
            ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d) => [d, [{ start: '10:00', end: '17:00' }]]),
          ),
        ),
      ],
    );
    try {
      const withCal = await get(owner(), `/v1/reporting/turnaround?${P}`);
      expect(withCal.body.calendar).toEqual({
        source: 'TENANT',
        name: 'Branch week',
        timezone: 'Asia/Kolkata',
      });
      const beta = withCal.body.stages
        .find((x: { stage: string }) => x.stage === 'LOGIN_TO_SANCTION')
        .lenders.find((l: { lenderId: string }) => l.lenderId === S.l2);
      expect(beta.averageWorkingDays).toBe(1);
    } finally {
      await env.admin.query(`delete from app.business_calendar where id = 'cal_dsa_test01'`);
    }
  });

  it('TEST-DSA-INT-004 a branch manager sees only their branch; another branch or its RM is 404', async () => {
    const bm = branchManager();
    const funnel = await get(bm, `/v1/reporting/lender-funnel?${P}`);
    expect(funnel.status).toBe(200);
    expect(funnel.body.scope).toEqual({ level: 'BRANCH', branchId: S.branch2, userId: null });
    expect(funnel.body.totals.current).toEqual({ leads: 1, logins: 1, sanctioned: 1, disbursed: 0 });
    expect(funnel.body.lenders.map((l: { lenderId: string }) => l.lenderId)).toEqual([S.l2]);
    const money = await get(bm, `/v1/reporting/commission-gap?${P}`);
    // At branch level received counts matched money only: Beta's 5,000 is not matched to a file yet.
    expect(money.body.totals).toMatchObject({ earned: { amount: '30000.00' }, received: { amount: '0.00' } });
    expect(money.body.unmatchedReceived).toBeNull();
    expect((await get(bm, `/v1/reporting/lender-funnel?${P}&branchId=${env.A.branchId}`)).status).toBe(404);
    expect((await get(bm, `/v1/reporting/turnaround?${P}&userId=${env.A.userIds[0]}`)).status).toBe(404);
    const drill = await get(bm, `/v1/reporting/drilldown?${P}`);
    expect(drill.body.data.map((r: { id: string; level: string }) => [r.level, r.id])).toEqual([
      ['USER', S.user2],
    ]);
  });

  it('TEST-DSA-INT-005 the owner drills organisation → branch → RM, page by page, and the figures add up', async () => {
    const page1 = await get(owner(), `/v1/reporting/drilldown?${P}&limit=1`);
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(1);
    expect(page1.body.meta.nextCursor).toEqual(expect.any(String));
    const page2 = await get(
      owner(),
      `/v1/reporting/drilldown?${P}&limit=1&cursor=${page1.body.meta.nextCursor}`,
    );
    const branches = [...page1.body.data, ...page2.body.data];
    expect(branches.map((b: { id: string }) => b.id).sort()).toEqual([env.A.branchId, S.branch2].sort());
    const main = branches.find((b: { id: string }) => b.id === env.A.branchId);
    expect(main).toMatchObject({
      level: 'BRANCH',
      leads: 1,
      logins: 1,
      sanctioned: 2,
      disbursed: 1,
      earned: { amount: '50000.00' },
      received: { amount: '42000.00' },
    });
    const rms = await get(owner(), `/v1/reporting/drilldown?${P}&branchId=${env.A.branchId}`);
    const u0 = rms.body.data.find((r: { id: string }) => r.id === env.A.userIds[0]);
    expect(u0).toMatchObject({
      level: 'USER',
      leads: 1,
      logins: 1,
      sanctioned: 1,
      earned: { amount: '50000.00' },
    });
    const one = await get(owner(), `/v1/reporting/lender-funnel?${P}&userId=${env.A.userIds[1]}`);
    expect(one.body.scope.level).toBe('USER');
    expect(one.body.totals.current).toEqual({ leads: 0, logins: 0, sanctioned: 1, disbursed: 0 });
  });

  it('TEST-DSA-INT-007 a lead with no owner, or owned by staff of another branch, lands in the UNASSIGNED row on the last page, so the RM rows add up to the branch', async () => {
    const insertLead = (id: string, owner: string | null) =>
      env.admin.query(
        `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, state,
                               owner_user_id, created_at, created_by, updated_by)
         values ($1, $2, $3, 'Synthetic Lead', '+919800000002', decode(md5($1), 'hex'), 'PL', 'WALK_IN', $6, $4, $5, 'iso', 'iso')`,
        // A lead with no owner is converted, archived or held by a queue (owner_present, BR-DOM-003); archived needs no links.
        [id, env.A.tenantId, env.A.branchId, owner, ist('2026-11-07T10:00:00'), owner ? 'NEW' : 'ARCHIVED'],
      );
    await insertLead('lead_dsa_unowned', null);
    await insertLead('lead_dsa_foreign', S.user2); // S.user2's primary branch is Pune, not this one
    try {
      type Row = { level: string; id: string; leads: number };
      const branch = (await get(owner(), `/v1/reporting/drilldown?${P}&limit=200`)).body.data.find(
        (r: Row) => r.id === env.A.branchId,
      );
      const rms: Row[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res = await get(
          owner(),
          `/v1/reporting/drilldown?${P}&branchId=${env.A.branchId}&limit=1${cursor ? `&cursor=${cursor}` : ''}`,
        );
        expect(res.status).toBe(200);
        cursor = res.body.meta.nextCursor;
        // The UNASSIGNED row comes only on the last page, after every RM.
        if (cursor) expect(res.body.data.some((r: Row) => r.level === 'UNASSIGNED')).toBe(false);
        rms.push(...res.body.data);
        pages += 1;
      } while (cursor && pages < 20);
      const rest = rms.filter((r) => r.level === 'UNASSIGNED');
      expect(rest).toHaveLength(1);
      expect(rest[0]).toMatchObject({ id: 'UNASSIGNED', name: 'Unassigned or another branch', leads: 2 });
      expect(rms.reduce((a, r) => a + r.leads, 0)).toBe(branch.leads);
      // At the organisation level every lead has a branch, so there is no remainder row.
      const org = (await get(owner(), `/v1/reporting/drilldown?${P}&limit=200`)).body.data;
      expect(org.some((r: Row) => r.level === 'UNASSIGNED')).toBe(false);
    } finally {
      await env.admin.query(`delete from app.lead where id in ('lead_dsa_unowned', 'lead_dsa_foreign')`);
    }
  });

  it('TEST-DSA-INT-006 an empty tenant shows zeros, not errors; another tenant’s branch is 404', async () => {
    const b = env.appAs(env.B, ['report.read']);
    const funnel = await get(b, `/v1/reporting/lender-funnel?${P}`);
    expect(funnel.status).toBe(200);
    expect(funnel.body.totals.current).toEqual({ leads: 0, logins: 0, sanctioned: 0, disbursed: 0 });
    expect(funnel.body.lenders).toEqual([]);
    const money = await get(b, `/v1/reporting/commission-gap?${P}`);
    expect(money.body.totals.earned).toEqual({ amount: '0.00', currency: 'INR' });
    expect(money.body.unmatchedReceived).toEqual({ amount: '0.00', currency: 'INR' });
    const tat = await get(b, `/v1/reporting/turnaround?${P}`);
    expect(
      tat.body.stages.every(
        (s: { count: number; averageWorkingDays: null }) => s.count === 0 && s.averageWorkingDays === null,
      ),
    ).toBe(true);
    expect((await get(owner(), `/v1/reporting/lender-funnel?${P}&branchId=${env.B.branchId}`)).status).toBe(
      404,
    );
    expect((await get(b, `/v1/reporting/drilldown?${P}&userId=${env.A.userIds[0]}`)).status).toBe(404);
  });
});
