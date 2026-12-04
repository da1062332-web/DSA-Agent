// TEST-SEC-001 cases for reporting MIS extracts (owner: Bhushan, task P4-05: API-RPT-MIS-001 GET /v1/reports/{code}/extract, plus the
// MIS run download through RPT-GET-REPORT-RUNS-BY-ID-DOWNLOAD). Tenant B holds every report and export permission and must never see a
// tenant A row: not by default, not by naming tenant A's branch or lender as a filter, and not by downloading tenant A's run. Tenant A
// extracts its own row as a control, so an empty file for B cannot be a broken route. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv, type TenantFixture } from '../harness';

const MIS: PermissionCode[] = ['report.read', 'report.manage', 'export.run', 'config.manage'];
let env: IsolationEnv;

async function seedOpenApplication(t: TenantFixture, s: string) {
  const u = t.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Isolation Borrower', $3, $4, $4)`,
    [`cust_iso_mis_${s}`, t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Iso Lender', 'NBFC', $3, $3)`,
    [`lnd_iso_mis_${s}`, t.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ($1, $2, $3, 'Iso PL', 'PL', '{SALARIED}', false, 'ACTIVE', $4, $4)`,
    [`prd_iso_mis_${s}`, t.tenantId, `lnd_iso_mis_${s}`, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                           tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $4)`,
    [`prv_iso_mis_${s}`, t.tenantId, `prd_iso_mis_${s}`, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status,
                                  created_by, updated_by)
     values ($1, $2, $3, $4, $5, daterange('2026-01-01', '2027-12-31'), array['PL'], 'ACTIVE', $6, $6)`,
    [`emp_iso_mis_${s}`, t.tenantId, t.orgId, `lnd_iso_mis_${s}`, `DSA_ISO_MIS_${s.toUpperCase()}`, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id, requested_amount,
                                       applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', $5, 300000, 'SALARIED', 'UNDER_REVIEW', $6, $6, $6)`,
    [`app_iso_mis_${s}`, t.tenantId, t.branchId, `cust_iso_mis_${s}`, `prv_iso_mis_${s}`, u],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status,
                                  created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, 1, 'DRAFT', $7, $7)`,
    [
      `lc_iso_mis_${s}`,
      t.tenantId,
      `app_iso_mis_${s}`,
      `lnd_iso_mis_${s}`,
      `prv_iso_mis_${s}`,
      `emp_iso_mis_${s}`,
      u,
    ],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedOpenApplication(env.A, 'a');
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const csv = async (t: TenantFixture, qs: string) => {
  const res = await request(env.appAs(t, MIS))
    .get(`/v1/reports/RPT_WIP/extract${qs}`)
    .buffer(true)
    .parse((r, cb) => {
      let d = '';
      r.setEncoding('utf8');
      r.on('data', (c: string) => (d += c));
      r.on('end', () => cb(null, d));
    });
  expect(res.status).toBe(200);
  return res.body as string;
};

describe('TEST-SEC-001 reporting MIS extracts: tenants never cross', () => {
  it('API-RPT-MIS-001: tenant A sees its own open application (control)', async () => {
    expect(await csv(env.A, '')).toContain('app_iso_mis_a');
  });

  it("API-RPT-MIS-001: tenant B never sees tenant A's rows, even naming A's branch or lender as a filter", async () => {
    for (const qs of ['', `?branchId=${env.A.branchId}`, '?lenderId=lnd_iso_mis_a']) {
      const body = await csv(env.B, qs);
      expect(body).not.toContain('app_iso_mis_a');
      expect(body).not.toContain('Isolation Borrower');
    }
  });

  it("RPT-GET-REPORT-RUNS-BY-ID-DOWNLOAD: tenant B cannot download tenant A's MIS run (404)", async () => {
    const run = await request(env.appAs(env.A, MIS))
      .post('/v1/reports/RPT_WIP/runs')
      .send({ parameters: {}, format: 'CSV' });
    expect(run.status, JSON.stringify(run.body)).toBe(202);
    const own = await request(env.appAs(env.A, MIS)).get(`/v1/report-runs/${run.body.id}/download`);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    await request(env.appAs(env.B, MIS)).get(`/v1/report-runs/${run.body.id}/download`).expect(404);
    // Another user of the same tenant: the run holds what its creator's scope allowed, so it is not theirs to download.
    await request(env.appAs(env.A, MIS, 1))
      .get(`/v1/report-runs/${run.body.id}/download`)
      .expect(404);
  });
});
