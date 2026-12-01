// TEST-SEC-001 cases for P2-05 DSA dashboards (owner: Dipanshu). Tenant A has a lead, a submitted lender case, earned commission
// and a paid statement line in November 2026. Tenant B holds report.read at TENANT scope and must see none of it: its figures are
// zeros, and naming tenant A's branch or user is 404. A tenant id in the query is refused.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const P = 'period=2026-11';
const ROUTES = ['lender-funnel', 'commission-gap', 'turnaround', 'drilldown'];

beforeAll(async () => {
  env = await startIsolationEnv();
  const t = env.A;
  const u = t.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ('lnd_iso_dsa', $1, 'Iso Dash Bank', 'BANK', 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
     values ('prd_iso_dsa', $1, 'lnd_iso_dsa', 'Iso PL', 'PL', '{SALARIED}', false, 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                           tenure_min_months, tenure_max_months, created_by)
     values ('prv_iso_dsa', $1, 'prd_iso_dsa', 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, created_by, updated_by)
     values ('emp_iso_dsa', $1, $2, 'lnd_iso_dsa', 'ISO-DASH', daterange('2026-01-01', '2027-12-31'), '{PL}', 'iso', 'iso')`,
    [t.tenantId, t.orgId],
  );
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                           created_at, created_by, updated_by)
     values ('lead_iso_dsa', $1, $2, 'Iso Lead', '+919800000002', decode(md5('lead_iso_dsa'), 'hex'), 'PL', 'WALK_IN', $3,
             '2026-11-05T10:00:00+05:30', 'iso', 'iso')`,
    [t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ('cust_iso_dsa', $1, 'INDIVIDUAL', 'Iso Dash', $2, 'iso', 'iso')`,
    [t.tenantId, t.branchId],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months,
                                       applicant_type, status, sales_owner_id, created_by, updated_by)
     values ('app_iso_dsa', $1, $2, 'cust_iso_dsa', 'PL', 500000.00, 36, 'SALARIED', 'DRAFT', $3, 'iso', 'iso')`,
    [t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status,
                                  submitted_at, submission_channel, created_by, updated_by)
     values ('lcs_iso_dsa', $1, 'app_iso_dsa', 'lnd_iso_dsa', 'prv_iso_dsa', 'emp_iso_dsa', 1, 'SUBMITTED',
             '2026-11-10T11:00:00+05:30', 'PORTAL', 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.commission_calculation (id, tenant_id, lender_id, tranche_id, application_id, event_date, basis_amount, rate,
                                             gross_amount, created_by, updated_by)
     values ('cc_iso_dsa', $1, 'lnd_iso_dsa', 'trn_iso_dsa', 'app_iso_dsa', '2026-11-12', 500000.00, 0.01, 5000.00, 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.lender_statement (id, tenant_id, lender_id, period, source_file_key, import_batch_id, file_sha256, created_by)
     values ('lst_iso_dsa', $1, 'lnd_iso_dsa', '2026-11', 'iso.csv', 'imp_iso', md5('iso'), 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.lender_statement_line (id, tenant_id, statement_id, loan_account_hash, customer_name_masked, disbursed_amount,
                                            commission_amount, paid_on)
     values ('lsl_iso_dsa', $1, 'lst_iso_dsa', md5('lsl'), 'I***', 500000.00, 4000.00, '2026-11-20')`,
    [t.tenantId],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 DSA dashboards: tenants never cross', () => {
  it("P2-05: tenant B's dashboards show none of tenant A's leads, cases or money", async () => {
    const a = env.appAs(env.A, ['report.read']);
    const b = env.appAs(env.B, ['report.read']);
    // Tenant A sees its own figures, so a zero for B is isolation, not an empty fixture.
    expect((await request(a).get(`/v1/reporting/lender-funnel?${P}`)).body.totals.current).toEqual({
      leads: 1,
      logins: 1,
      sanctioned: 0,
      disbursed: 0,
    });
    const funnel = await request(b).get(`/v1/reporting/lender-funnel?${P}`);
    expect(funnel.status).toBe(200);
    expect(funnel.body.totals.current).toEqual({ leads: 0, logins: 0, sanctioned: 0, disbursed: 0 });
    expect(funnel.body.lenders).toEqual([]);
    const money = await request(b).get(`/v1/reporting/commission-gap?${P}`);
    expect(money.body.totals.earned.amount).toBe('0.00');
    expect(money.body.totals.received.amount).toBe('0.00');
    expect(money.body.lenders).toEqual([]);
    const tat = await request(b).get(`/v1/reporting/turnaround?${P}`);
    expect(tat.body.stages.map((s: { count: number }) => s.count)).toEqual([0, 0, 0]);
    const drill = await request(b).get(`/v1/reporting/drilldown?${P}`);
    expect(drill.body.data.map((r: { id: string }) => r.id)).toEqual([env.B.branchId]);
  });

  it("P2-05: tenant A's branch or user named by tenant B is 404 on every dashboard route", async () => {
    const b = env.appAs(env.B, ['report.read']);
    for (const route of ROUTES) {
      for (const q of [`branchId=${env.A.branchId}`, `userId=${env.A.userIds[0]}`]) {
        const res = await request(b).get(`/v1/reporting/${route}?${P}&${q}`);
        expect(res.status, `${route} ${q}`).toBe(404);
      }
    }
  });

  it('P2-05: a tenant id in the query is not accepted', async () => {
    const b = env.appAs(env.B, ['report.read']);
    for (const route of ROUTES) {
      const res = await request(b).get(`/v1/reporting/${route}?${P}&tenantId=${env.A.tenantId}`);
      expect(res.status, route).toBe(422);
    }
  });
});
