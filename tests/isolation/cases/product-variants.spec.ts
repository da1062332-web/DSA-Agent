// TEST-SEC-001 cases for P4-04 product variants (owner: Dipanshu). Tenant A has a disbursed application and a draft with an insurance
// line. Tenant B, with every application permission, cannot read or remove the line (404), cannot list top-up candidates on A's file
// (404), and cannot point a top-up of its own at A's disbursed application (422, the same answer as for an unknown id).
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CODES = ['application.create', 'application.update', 'application.read'] as const;
let draftId = '';
let lineId = '';

beforeAll(async () => {
  env = await startIsolationEnv();
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  for (const t of [env.A, env.B]) {
    const s = t === env.A ? 'a' : 'b';
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', 'Iso Variant Borrower', $3, 'iso', 'iso')`,
      [`cust_iso_var_${s}`, t.tenantId, t.branchId],
    );
  }
  const t = env.A;
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ('lnd_iso_var', $1, 'Iso Bank', 'BANK', 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
     values ('prd_iso_var', $1, 'lnd_iso_var', 'Iso PL', 'PL', '{SALARIED}', false, 'iso', 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                           tenure_min_months, tenure_max_months, created_by)
     values ('prv_iso_var', $1, 'prd_iso_var', 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, 'iso')`,
    [t.tenantId],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                       status, sales_owner_id, product_version_id, created_by, updated_by)
     values ('app_iso_var_parent', $1, $2, 'cust_iso_var_a', 'PL', 500000, 'SALARIED', 'DISBURSED', $3, 'prv_iso_var', 'iso', 'iso')`,
    [t.tenantId, t.branchId, t.userIds[0]],
  );
  const a = env.appAs(env.A, [...CODES]);
  const draft = await request(a)
    .post('/v1/applications')
    .set('Idempotency-Key', 'iso-var-draft-0001')
    .send({
      customerId: 'cust_iso_var_a',
      branchId: t.branchId,
      productCategory: 'PL',
      requestedAmount: { amount: '200000.00', currency: 'INR' },
      applicantType: 'SALARIED',
    });
  draftId = draft.body.id;
  const line = await request(a)
    .post(`/v1/applications/${draftId}/insurance-lines`)
    .set('Idempotency-Key', 'iso-var-line-0001')
    .send({
      insuranceType: 'CREDIT_LIFE',
      premium: { amount: '8500.00', currency: 'INR' },
      provider: 'Iso Life',
    });
  lineId = line.body.id;
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 P4-04 product variants', () => {
  const b = () => env.appAs(env.B, [...CODES]);

  it("TEST-SEC-001-VAR-01 tenant B can neither list nor remove tenant A's insurance line", async () => {
    expect(lineId).toMatch(/^ins_/);
    expect((await request(b()).get(`/v1/applications/${draftId}/insurance-lines`)).status).toBe(404);
    expect((await request(b()).delete(`/v1/applications/${draftId}/insurance-lines/${lineId}`)).status).toBe(
      404,
    );
    const { rows } = await env.admin.query(
      `select removed_at from app.application_insurance_line where id = $1`,
      [lineId],
    );
    expect(rows).toEqual([{ removed_at: null }]);
  });

  it("TEST-SEC-001-VAR-02 tenant B cannot list top-up candidates of tenant A's customer", async () => {
    expect((await request(b()).get('/v1/customers/cust_iso_var_a/top-up-candidates')).status).toBe(404);
  });

  it("TEST-SEC-001-VAR-03 tenant B cannot top up tenant A's disbursed application: 422, as for an unknown id", async () => {
    const res = await request(b())
      .post('/v1/applications')
      .set('Idempotency-Key', 'iso-var-b-0001')
      .send({
        customerId: 'cust_iso_var_b',
        branchId: env.B.branchId,
        productCategory: 'PL',
        requestedAmount: { amount: '100000.00', currency: 'INR' },
        applicantType: 'SALARIED',
        productVariant: 'TOP_UP',
        topUpOfApplicationId: 'app_iso_var_parent',
      });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain(env.A.tenantId);
  });
});
