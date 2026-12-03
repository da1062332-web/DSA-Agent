// P4-04 product variants against a real database (owner: Dipanshu). A throwaway PostgreSQL 16 container with every migration applied,
// connected as dsa_api with the production dependencies. Synthetic data only.
//   Balance transfer: stored with its loan, a loan account number is refused (422), and matching counts obligations without its EMI.
//   Top-up: only onto a disbursed application of the same customer; anything else is 422.
//   Old files stay valid: an application created without a variant is FRESH.
//   Insurance: added, listed, removed (row kept), and readable by the commission engine through ApplicationPort.
import type { BorrowerFinancials, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { prefillInputs } from '../src/modules/origination/applications/lender-matches';
import { testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const CUST = 'cust_var_1';
const OTHER_CUST = 'cust_var_2';
const PARENT = 'app_var_parent'; // DISBURSED, CUST
const OPEN = 'app_var_open'; // SANCTIONED, CUST: not yet a valid top-up parent
const FOREIGN = 'app_var_foreign'; // DISBURSED, OTHER_CUST
const CODES = ['application.create', 'application.update', 'application.read'] as const;
const bt = {
  existingLenderName: 'Synthetic Finance Ltd',
  outstandingPrincipal: { amount: '400000.00', currency: 'INR' },
  currentEmi: { amount: '12500.00', currency: 'INR' },
  monthsPaid: 18,
};
let n = 0;
const app = () => env.appAs(env.A, [...CODES]);
const create = (extra: Record<string, unknown>) =>
  request(app())
    .post('/v1/applications')
    .set('Idempotency-Key', `idem-var-${++n}`)
    .send({
      customerId: CUST,
      branchId: env.A.branchId,
      productCategory: 'PL',
      requestedAmount: { amount: '300000.00', currency: 'INR' },
      applicantType: 'SALARIED',
      ...extra,
    });
const patch = (id: string, version: number, body: Record<string, unknown>) =>
  request(app()).patch(`/v1/applications/${id}`).set('If-Match', `"${version}"`).send(body);
/** One synthetic lender, product and version, shared by the seeded disbursed files. */
async function seedProductVersion(
  q: (text: string, values: unknown[]) => Promise<unknown>,
  tenantId: string,
): Promise<void> {
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ('lnd_var', $1, 'Synthetic Bank', 'BANK', 'iso', 'iso')`,
    [tenantId],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
     values ('prd_var', $1, 'lnd_var', 'Synthetic PL', 'PL', '{SALARIED}', false, 'iso', 'iso')`,
    [tenantId],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                           tenure_min_months, tenure_max_months, created_by)
     values ('prv_var', $1, 'prd_var', 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, 'iso')`,
    [tenantId],
  );
}
const issue = (res: request.Response) => res.body.error?.details?.map((d: { issue: string }) => d.issue);

beforeAll(async () => {
  env = await startIsolationEnv();
  const t = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  // A disbursed file needs a product version (the T-APP-01 guard): one synthetic lender, product and version.
  await seedProductVersion(q, t.tenantId);
  for (const [id, name] of [
    [CUST, 'Synthetic Borrower'],
    [OTHER_CUST, 'Another Synthetic Borrower'],
  ]) {
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', $3, $4, 'iso', 'iso')`,
      [id, t.tenantId, name, t.branchId],
    );
  }
  for (const [id, cust, status] of [
    [PARENT, CUST, 'DISBURSED'],
    [OPEN, CUST, 'SANCTIONED'],
    [FOREIGN, OTHER_CUST, 'DISBURSED'],
  ]) {
    await q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                         status, sales_owner_id, product_version_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'PL', 500000, 'SALARIED', $5, $6, 'prv_var', 'iso', 'iso')`,
      [id, t.tenantId, t.branchId, cust, status, t.userIds[0]],
    );
  }
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('P4-04 product variants against PostgreSQL', () => {
  it('TEST-VAR-INT-001 an application created without a variant is FRESH, and so is every older file', async () => {
    const res = await create({});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      productVariant: 'FRESH',
      topUpOfApplicationId: null,
      balanceTransfer: null,
    });
    const old = await request(app()).get(`/v1/applications/${PARENT}`);
    expect(old.body).toMatchObject({ productVariant: 'FRESH', balanceTransfer: null });
  });

  it('TEST-VAR-INT-002 a balance transfer is stored with the loan it moves; a loan account number is refused with 422', async () => {
    const res = await create({ productVariant: 'BALANCE_TRANSFER', balanceTransfer: bt });
    expect(res.status).toBe(201);
    expect(res.body.balanceTransfer).toEqual(bt);
    const audit = await env.admin.query(
      `select after from app.audit_event where entity_id = $1 and action = 'application.variant_changed'`,
      [res.body.id],
    );
    expect(JSON.stringify(audit.rows)).not.toContain('Synthetic Finance'); // amounts and the lender stay out of the audit row

    for (const body of [
      { productVariant: 'BALANCE_TRANSFER', balanceTransfer: { ...bt, loanAccountNumber: '004512345678' } },
      {
        productVariant: 'BALANCE_TRANSFER',
        balanceTransfer: { ...bt, existingLenderName: 'Bank 004512345678' },
      },
      { productVariant: 'BALANCE_TRANSFER' },
      { balanceTransfer: bt },
    ]) {
      const bad = await create(body);
      expect(bad.status, JSON.stringify(body)).toBe(422);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    }
    const [{ count }] = (
      await env.admin.query(
        `select count(*)::int as count from app.application_transfer_detail where existing_lender_name like 'Bank 0%'`,
      )
    ).rows;
    expect(count).toBe(0);
  });

  it('TEST-VAR-INT-003 a top-up must point to a disbursed application of the same customer', async () => {
    const ok = await create({ productVariant: 'TOP_UP', topUpOfApplicationId: PARENT });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ productVariant: 'TOP_UP', topUpOfApplicationId: PARENT });
    for (const parent of [OPEN, FOREIGN, 'app_not_there', ok.body.id]) {
      const bad = await create({ productVariant: 'TOP_UP', topUpOfApplicationId: parent });
      expect(bad.status, parent).toBe(422);
      expect(issue(bad)).toEqual(['NOT_A_DISBURSED_APPLICATION_OF_THIS_CUSTOMER']);
    }
    const other = await request(env.appAs(env.B, [...CODES])).get(`/v1/customers/${CUST}/top-up-candidates`);
    expect(other.status).toBe(404); // another tenant's file is not found
    const candidates = await request(app()).get(`/v1/customers/${CUST}/top-up-candidates`);
    expect(candidates.body.data.map((c: { id: string }) => c.id)).toEqual([PARENT]);
  });

  it('TEST-VAR-INT-004 editing: switching to a balance transfer adds the loan, switching back to fresh removes it', async () => {
    const created = await create({});
    let res = await patch(created.body.id, created.body.version, {
      productVariant: 'BALANCE_TRANSFER',
      balanceTransfer: bt,
    });
    expect(res.status).toBe(200);
    expect(res.body.balanceTransfer).toEqual(bt);
    res = await patch(created.body.id, res.body.version, { balanceTransfer: { ...bt, monthsPaid: 19 } });
    expect(res.body.balanceTransfer.monthsPaid).toBe(19);
    res = await patch(created.body.id, res.body.version, { productVariant: 'FRESH' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ productVariant: 'FRESH', balanceTransfer: null });
    const left = await env.admin.query(
      `select id from app.application_transfer_detail where application_id = $1`,
      [created.body.id],
    );
    expect(left.rows).toEqual([]);
    const bad = await patch(created.body.id, res.body.version, {
      productVariant: 'TOP_UP',
      topUpOfApplicationId: FOREIGN,
    });
    expect(bad.status).toBe(422);
  });

  it('TEST-VAR-INT-005 insurance lines: added with their commission category, listed, removed (row kept), read by ApplicationPort', async () => {
    const created = await create({});
    const add = (body: Record<string, unknown>) =>
      request(app())
        .post(`/v1/applications/${created.body.id}/insurance-lines`)
        .set('Idempotency-Key', `idem-ins-${++n}`)
        .send(body);
    const line = await add({
      insuranceType: 'CREDIT_LIFE',
      premium: { amount: '8500.00', currency: 'INR' },
      provider: 'Synthetic Life',
    });
    expect(line.status).toBe(201);
    expect(line.body).toMatchObject({
      commissionCategory: 'INS_CREDIT_LIFE',
      premium: { amount: '8500.00', currency: 'INR' },
    });
    await add({
      insuranceType: 'HEALTH',
      premium: { amount: '4200.00', currency: 'INR' },
      provider: 'Synthetic Health',
    });
    expect(
      (await add({ insuranceType: 'MOTOR', premium: { amount: '1.00', currency: 'INR' }, provider: 'X Ins' }))
        .status,
    ).toBe(422);

    const ctx = {
      principal: testPrincipal({ tenantId: env.A.tenantId, id: env.A.userIds[0] }),
      correlationId: 'corr_var_int',
      now: new Date(),
    } as RequestContext;
    const lines = await createTxRunner(env.db).withTenantTx(ctx, (tx) =>
      env.deps.applicationPort!.getInsuranceLines!(tx, ctx, created.body.id),
    );
    expect(lines.map((l) => l.commissionCategory)).toEqual(['INS_CREDIT_LIFE', 'INS_HEALTH']);

    expect(
      (await request(app()).delete(`/v1/applications/${created.body.id}/insurance-lines/${line.body.id}`))
        .status,
    ).toBe(204);
    expect(
      (await request(app()).delete(`/v1/applications/${created.body.id}/insurance-lines/${line.body.id}`))
        .status,
    ).toBe(404);
    const list = await request(app()).get(`/v1/applications/${created.body.id}/insurance-lines`);
    expect(list.body.data.map((l: { insuranceType: string }) => l.insuranceType)).toEqual(['HEALTH']);
    const kept = await env.admin.query(
      `select removed_at from app.application_insurance_line where id = $1`,
      [line.body.id],
    );
    expect(kept.rows[0]!.removed_at).not.toBeNull();
    // Another tenant can neither read nor change it.
    const b = env.appAs(env.B, [...CODES]);
    expect((await request(b).get(`/v1/applications/${created.body.id}/insurance-lines`)).status).toBe(404);
    expect(
      (await request(b).delete(`/v1/applications/${created.body.id}/insurance-lines/${line.body.id}`)).status,
    ).toBe(404);
  });

  it('TEST-VAR-INT-006 matching: a balance transfer takes its EMI off the obligations, never below zero', async () => {
    const created = await create({ productVariant: 'BALANCE_TRANSFER', balanceTransfer: bt });
    const ctx = {
      principal: testPrincipal({ tenantId: env.A.tenantId, id: env.A.userIds[0] }),
      correlationId: 'corr_var_match',
      now: new Date(),
    } as RequestContext;
    const financials = (obligations: string): BorrowerFinancials => ({
      customerId: CUST,
      partyType: 'INDIVIDUAL',
      monthlyIncome: { amount: '60000.00', currency: 'INR' },
      monthlyObligations: { amount: obligations, currency: 'INR' },
      employmentType: null,
      constitution: null,
      vintageMonths: null,
      birthYear: null,
      pincode: null,
    });
    const prefill = (obligations: string) =>
      createTxRunner(env.db).withTenantTx(ctx, async (tx) => {
        const row = (
          await env.admin.query(`select * from app.loan_application where id = $1`, [created.body.id])
        ).rows[0];
        return prefillInputs(tx, ctx, row, {
          borrowerFinancialsPort: { getFinancials: async () => [financials(obligations)] },
        });
      });
    const r = await prefill('20000.00');
    expect(r.inputs.monthlyObligations).toEqual({ amount: '7500.00', currency: 'INR' });
    expect(r.sources.monthlyObligations).toBe('BALANCE_TRANSFER');
    expect((await prefill('10000.00')).inputs.monthlyObligations).toEqual({
      amount: '0.00',
      currency: 'INR',
    });
  });

  it('TEST-VAR-INT-007 a user with application.read only (the DSA owner) can read variants and insurance but every write is 403 and changes nothing', async () => {
    // A balance-transfer file with one insurance line, made by a user who may edit.
    const created = await create({ productVariant: 'BALANCE_TRANSFER', balanceTransfer: bt });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const line = await request(app())
      .post(`/v1/applications/${id}/insurance-lines`)
      .set('Idempotency-Key', `idem-ins-${++n}`)
      .send({
        insuranceType: 'CREDIT_LIFE',
        premium: { amount: '8500.00', currency: 'INR' },
        provider: 'Synthetic Life',
      });
    expect(line.status).toBe(201);
    const snapshot = async () => ({
      app: (
        await env.admin.query(
          `select product_variant, top_up_of_application_id, lock_version from app.loan_application where id = $1`,
          [id],
        )
      ).rows,
      transfer: (
        await env.admin.query(
          `select existing_lender_name, outstanding_principal::text, current_emi::text, months_paid, lock_version
             from app.application_transfer_detail where application_id = $1`,
          [id],
        )
      ).rows,
      insurance: (
        await env.admin.query(
          `select id, premium::text, removed_at from app.application_insurance_line where application_id = $1 order by id`,
          [id],
        )
      ).rows,
      files: (
        await env.admin.query(`select count(*)::int as n from app.loan_application where tenant_id = $1`, [
          env.A.tenantId,
        ])
      ).rows[0],
    });
    const before = await snapshot();

    const reader = env.appAs(env.A, ['application.read']);
    // Reads are allowed.
    const file = await request(reader).get(`/v1/applications/${id}`);
    expect(file.status).toBe(200);
    expect(file.body).toMatchObject({ productVariant: 'BALANCE_TRANSFER', balanceTransfer: bt });
    expect((await request(reader).get(`/v1/applications/${id}/insurance-lines`)).status).toBe(200);
    expect((await request(reader).get(`/v1/customers/${CUST}/top-up-candidates`)).status).toBe(200);

    // Every write is refused, before anything is checked or written.
    const writes: [string, request.Test][] = [
      [
        'create a balance-transfer application',
        request(reader)
          .post('/v1/applications')
          .set('Idempotency-Key', `idem-var-ro-${++n}`)
          .send({
            customerId: CUST,
            branchId: env.A.branchId,
            productCategory: 'PL',
            requestedAmount: { amount: '300000.00', currency: 'INR' },
            applicantType: 'SALARIED',
            productVariant: 'BALANCE_TRANSFER',
            balanceTransfer: bt,
          }),
      ],
      [
        'change the variant to a top-up',
        request(reader)
          .patch(`/v1/applications/${id}`)
          .set('If-Match', `"${file.body.version}"`)
          .send({ productVariant: 'TOP_UP', topUpOfApplicationId: PARENT }),
      ],
      [
        'edit the balance transfer',
        request(reader)
          .patch(`/v1/applications/${id}`)
          .set('If-Match', `"${file.body.version}"`)
          .send({ balanceTransfer: { ...bt, monthsPaid: 30 } }),
      ],
      [
        'add an insurance line',
        request(reader)
          .post(`/v1/applications/${id}/insurance-lines`)
          .set('Idempotency-Key', `idem-ins-ro-${++n}`)
          .send({
            insuranceType: 'HEALTH',
            premium: { amount: '4200.00', currency: 'INR' },
            provider: 'Synthetic Health',
          }),
      ],
      [
        'remove the insurance line',
        request(reader).delete(`/v1/applications/${id}/insurance-lines/${line.body.id}`),
      ],
    ];
    for (const [what, call] of writes) {
      const res = await call;
      expect(res.status, what).toBe(403);
      expect(res.body.error.code, what).toBe('FORBIDDEN');
    }

    expect(await snapshot()).toEqual(before);
  });
});
