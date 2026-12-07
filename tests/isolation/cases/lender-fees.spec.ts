// TEST-SEC-001 cases for lender fee tracking (owner: Devyani, task P4-09, migration 0143). A fee row says what a
// bank charged a named borrower and carries the bank's receipt reference, so a leak is commercial information about
// somebody else's customer. Three things are checked here that a unit test cannot: that the tenant predicate holds
// against a real database with RLS, that a tenant B principal holding every admin permission reads none of tenant
// A's fees, and that the column's own CHECKs hold even against a connection that bypasses the service.
// The behaviour itself is in apps/api/test/lender-fees.spec.ts.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CODES: PermissionCode[] = [
  ...ALL_ADMIN,
  'application.read',
  'lender_case.read',
  'lender_case.update_status',
];

/** The whole chain a lender case needs, for one tenant, suffixed so A's and B's rows never collide. */
async function seedCase(t: IsolationEnv['A'], s: string) {
  const u = t.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);

  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Fee Customer', $3, $4, $4)`,
    [`cust_lfee_${s}`, t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ($1, $2, 'Fee Lender', 'NBFC', $3, $3)`,
    [`lnd_lfee_${s}`, t.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ($1, $2, $3, 'Fee Product', 'PL', '{SALARIED}', false, 'ACTIVE', $4, $4)`,
    [`prd_lfee_${s}`, t.tenantId, `lnd_lfee_${s}`, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $4)`,
    [`prv_lfee_${s}`, t.tenantId, `prd_lfee_${s}`, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                  status, created_by, updated_by)
     values ($1, $2, $3, $4, $5, daterange(current_date - 30, current_date + 365), array['PL'], 'ACTIVE', $6, $6)`,
    [`emp_lfee_${s}`, t.tenantId, t.orgId, `lnd_lfee_${s}`, `DSA_LFEE_${s.toUpperCase()}`, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id,
                                       requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', $5, 300000, 'SALARIED', 'DOCUMENTS_PENDING', $6, $6, $6)`,
    [`app_lfee_${s}`, t.tenantId, t.branchId, `cust_lfee_${s}`, `prv_lfee_${s}`, u],
  );
  // SUBMITTED is the state a lender fee actually arises in: the bank has the file and wants its IMD before it
  // will look at it. lender_case_check requires a submitted case to say when and how it went, so both are given
  // here rather than leaving the case in DRAFT, which no fee would hang off in practice.
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id,
                                  attempt_no, status, submitted_at, submission_channel, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, 1, 'SUBMITTED', now(), 'PORTAL', $7, $7)`,
    [`lcs_lfee_${s}`, t.tenantId, `app_lfee_${s}`, `lnd_lfee_${s}`, `prv_lfee_${s}`, `emp_lfee_${s}`, u],
  );
  await q(
    `insert into app.lender_fee_record (id, tenant_id, lender_case_id, fee_type, amount, status, created_by, updated_by)
     values ($1, $2, $3, 'IMD', $4, 'EXPECTED', $5, $5)`,
    [`lfee_${s}1`, t.tenantId, `lcs_lfee_${s}`, s === 'a' ? '2500.00' : '7700.00', u],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedCase(env.A, 'a');
  await seedCase(env.B, 'b');
});
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 lender fees: tenants never cross', () => {
  it('API-LCS-011: each tenant reads only the fees on its own case', async () => {
    const a = await request(env.appAs(env.A, CODES)).get('/v1/lender-cases/lcs_lfee_a/fees');
    expect(a.status).toBe(200);
    expect(a.body.data.map((f: { id: string }) => f.id)).toEqual(['lfee_a1']);
    // The amount comes back, so a crossed row would be visible rather than merely counted.
    expect(a.body.data[0].amount).toEqual({ amount: '2500.00', currency: 'INR' });

    const b = await request(env.appAs(env.B, CODES)).get('/v1/lender-cases/lcs_lfee_b/fees');
    expect(b.status).toBe(200);
    expect(b.body.data.map((f: { id: string }) => f.id)).toEqual(['lfee_b1']);
    expect(b.body.data[0].amount).toEqual({ amount: '7700.00', currency: 'INR' });
  });

  it("API-LCS-011: naming another tenant's case is 404, never that tenant's fees", async () => {
    const res = await request(env.appAs(env.B, CODES)).get('/v1/lender-cases/lcs_lfee_a/fees');
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('2500.00');
  });

  it('API-LCS-012: a fee written by tenant B lands under tenant B, with no field to aim elsewhere', async () => {
    const res = await request(env.appAs(env.B, CODES))
      .post('/v1/lender-cases/lcs_lfee_b/fees')
      .send({ feeType: 'LOGIN', amount: { amount: '1100.00', currency: 'INR' } });
    expect(res.status).toBe(201);

    // The tenant comes only from the token, so this proves the row landed where the token says.
    const crossed = await env.admin.query(
      `select count(*)::int as n from app.lender_fee_record where tenant_id = $1 and amount = 1100.00`,
      [env.A.tenantId],
    );
    expect(crossed.rows[0].n).toBe(0);
  });

  it("API-LCS-013: tenant B cannot update tenant A's fee, even naming both ids", async () => {
    const res = await request(env.appAs(env.B, CODES))
      .patch('/v1/lender-cases/lcs_lfee_a/fees/lfee_a1')
      .set('If-Match', '"0"')
      .send({ status: 'WAIVED' });
    expect(res.status).toBe(404);

    const untouched = await env.admin.query(
      `select status from app.lender_fee_record where id = 'lfee_a1'`,
      [],
    );
    expect(untouched.rows[0].status).toBe('EXPECTED');
  });

  it('lender_fee_record refuses an account-shaped receipt reference, even from the admin connection', async () => {
    // The database is the backstop, not the service: an import or a backfill never reaches freeTextNoS3, and
    // CLAUDE.md keeps UTR, loan account and bank details out of this product entirely.
    await expect(
      env.admin.query(
        `insert into app.lender_fee_record (id, tenant_id, lender_case_id, fee_type, amount, status, receipt_ref,
                                            created_by, updated_by)
         values ($1, $2, $3, 'IMD', 1000.00, 'EXPECTED', '123456789012', $4, $4)`,
        ['lfee_bad_utr', env.A.tenantId, 'lcs_lfee_a', env.A.userIds[0]],
      ),
    ).rejects.toThrow(/receipt_ref/);
  });

  it('lender_fee_record refuses a paid fee with no date, and an expected fee with one', async () => {
    const u = env.A.userIds[0];
    await expect(
      env.admin.query(
        `insert into app.lender_fee_record (id, tenant_id, lender_case_id, fee_type, amount, status, created_by, updated_by)
         values ($1, $2, 'lcs_lfee_a', 'IMD', 1000.00, 'PAID', $3, $3)`,
        ['lfee_paid_nodate', env.A.tenantId, u],
      ),
    ).rejects.toThrow(/lender_fee_record/);

    await expect(
      env.admin.query(
        `insert into app.lender_fee_record (id, tenant_id, lender_case_id, fee_type, amount, status, paid_on, created_by, updated_by)
         values ($1, $2, 'lcs_lfee_a', 'IMD', 1000.00, 'EXPECTED', current_date, $3, $3)`,
        ['lfee_expected_dated', env.A.tenantId, u],
      ),
    ).rejects.toThrow(/lender_fee_record/);
  });

  it('dsa_app can never delete a lender fee: a mistake is WAIVED, so the audit trail keeps its subject', async () => {
    const res = await env.admin.query(
      `select count(*)::int as n
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
         cross join lateral aclexplode(c.relacl) a
         join pg_roles r on r.oid = a.grantee
        where n.nspname = 'app' and c.relname = 'lender_fee_record'
          and r.rolname = 'dsa_app' and a.privilege_type = 'DELETE'`,
      [],
    );
    expect(res.rows[0].n).toBe(0);
  });
});
