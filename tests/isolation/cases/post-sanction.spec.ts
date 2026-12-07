// TEST-SEC-001 cases for post-sanction tracking (owner: Devyani, task P4-10, migration 0144). A tenant B principal
// holding every admin permission must not read or write tenant A's conditions, documents, offer or mandate state:
// each answers 404, and tenant A's rows are untouched. The behaviour itself is in apps/api/test/post-sanction.spec.ts.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const SANCTION_A = 'snc_iso_psc_a1';
const CONDITION_A = 'scnd_iso_psc_a1';
const ITEM_A = 'opdd_iso_psc_a1';
const CODES: PermissionCode[] = [...ALL_ADMIN, 'sanction.read', 'sanction.record'];

/** The smallest chain that can carry a sanction: customer, lead, lender, product, empanelment, application, case. */
async function sanctionChain(t: IsolationEnv['A'], suffix: string, sanctionId: string) {
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  const u = t.userIds[0];
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Post Sanction Borrower', $3, $4, $4)`,
    [`cust_psc_${suffix}`, t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ($1, $2, $3, 'Post Sanction Lead', $4, decode($5, 'hex'), 'PL', 'PHONE', $6, $6, $6)`,
    [
      `lead_psc_${suffix}`,
      t.tenantId,
      t.branchId,
      suffix === 'a1' ? '+919876500091' : '+919876500092',
      suffix === 'a1' ? '000000000000000000000000000000c1' : '000000000000000000000000000000c2',
      u,
    ],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ($1, $2, 'Post Sanction Lender', 'BANK', $3, $3)`,
    [`lnd_psc_${suffix}`, t.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ($1, $2, $3, 'Post Sanction Product', 'PL', '{SALARIED}', false, 'ACTIVE', $4, $4)`,
    [`prd_psc_${suffix}`, t.tenantId, `lnd_psc_${suffix}`, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $4)`,
    [`prv_psc_${suffix}`, t.tenantId, `prd_psc_${suffix}`, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                  status, created_by, updated_by)
     values ($1, $2, $3, $4, $5, daterange(current_date - 30, current_date + 365), array['PL'], 'ACTIVE', $6, $6)`,
    [`emp_psc_${suffix}`, t.tenantId, t.orgId, `lnd_psc_${suffix}`, `DSA_PSC_${suffix.toUpperCase()}`, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, product_version_id,
                                       requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, $5, 'PL', $6, 300000, 'SALARIED', 'DOCUMENTS_PENDING', $7, $7, $7)`,
    [
      `app_psc_${suffix}`,
      t.tenantId,
      t.branchId,
      `cust_psc_${suffix}`,
      `lead_psc_${suffix}`,
      `prv_psc_${suffix}`,
      u,
    ],
  );
  await q(
    // A case past PACKAGE_READY has to carry submitted_at and submission_channel (migration 0022's table CHECK).
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no,
                                  status, submitted_at, submission_channel, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, 1, 'SANCTIONED', now(), 'EMAIL', $7, $7)`,
    [
      `lc_psc_${suffix}`,
      t.tenantId,
      `app_psc_${suffix}`,
      `lnd_psc_${suffix}`,
      `prv_psc_${suffix}`,
      `emp_psc_${suffix}`,
      u,
    ],
  );
  await q(
    `insert into app.sanction (id, tenant_id, lender_case_id, version, amount, tenure_months, rate_value, rate_type,
                               sanction_date, valid_until, created_by, updated_by)
     values ($1, $2, $3, 1, 300000, 36, 12.5, 'FIXED', current_date, current_date + 60, $4, $4)`,
    [sanctionId, t.tenantId, `lc_psc_${suffix}`, u],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await sanctionChain(env.A, 'a1', SANCTION_A);
  await sanctionChain(env.B, 'b1', 'snc_iso_psc_b1');

  const a = env.A;
  await env.admin.query(
    `insert into app.sanction_condition (id, tenant_id, sanction_id, text, status, due_date, source, created_by, updated_by)
     values ($1, $2, $3, 'PDC cheques within 15 days', 'OPEN', current_date + 10, 'LETTER', $4, $4)`,
    [CONDITION_A, a.tenantId, SANCTION_A, a.userIds[0]],
  );
  await env.admin.query(
    `insert into app.otc_pdd_item (id, tenant_id, sanction_id, kind, description, status, due_date, created_by, updated_by)
     values ($1, $2, $3, 'PDD', 'Registered sale deed', 'PENDING', current_date + 10, $4, $4)`,
    [ITEM_A, a.tenantId, SANCTION_A, a.userIds[0]],
  );
});
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 post-sanction tracking: tenants never cross', () => {
  it('API-SND-007: tenant A reads its own tab; tenant B gets 404 for the same sanction', async () => {
    const own = await request(env.appAs(env.A, CODES)).get(`/v1/sanctions/${SANCTION_A}/post-sanction`);
    expect(own.status).toBe(200);
    expect(own.body.conditions).toHaveLength(1);
    expect(own.body.items).toHaveLength(1);

    const hostile = await request(env.appAs(env.B, CODES)).get(`/v1/sanctions/${SANCTION_A}/post-sanction`);
    expect(hostile.status).toBe(404);
  });

  it('API-SND-009 API-SND-011 API-SND-013: tenant B cannot add anything to a tenant A sanction', async () => {
    const b = env.appAs(env.B, CODES);
    expect(
      (await request(b).post(`/v1/sanctions/${SANCTION_A}/conditions`).send({ text: 'Hostile condition' }))
        .status,
    ).toBe(404);
    expect(
      (
        await request(b)
          .post(`/v1/sanctions/${SANCTION_A}/pdd-items`)
          .send({ kind: 'OTC', description: 'Hostile document' })
      ).status,
    ).toBe(404);
    expect(
      (await request(b).post(`/v1/sanctions/${SANCTION_A}/offer`).send({ finalTenureMonths: 12 })).status,
    ).toBe(404);

    const counts = await env.admin.query(
      `select (select count(*)::int from app.sanction_condition where tenant_id = $1) as conditions,
              (select count(*)::int from app.otc_pdd_item where tenant_id = $1) as items,
              (select count(*)::int from app.sanction_offer where tenant_id = $1) as offers`,
      [env.A.tenantId],
    );
    expect(counts.rows[0]).toEqual({ conditions: 1, items: 1, offers: 0 });
  });

  it('API-SND-010 API-SND-012: tenant B cannot close a tenant A condition or receive its document', async () => {
    const b = env.appAs(env.B, CODES);
    expect(
      (await request(b).patch(`/v1/conditions/${CONDITION_A}`).set('If-Match', '"0"').send({ status: 'MET' }))
        .status,
    ).toBe(404);
    expect(
      (await request(b).patch(`/v1/pdd-items/${ITEM_A}`).set('If-Match', '"0"').send({ status: 'RECEIVED' }))
        .status,
    ).toBe(404);

    const rows = await env.admin.query(
      `select status, lock_version from app.sanction_condition where id = $1`,
      [CONDITION_A],
    );
    expect(rows.rows[0]).toEqual({ status: 'OPEN', lock_version: 0 });
  });

  it('API-SND-008: tenant B cannot record mandate or e-signature state on a tenant A sanction', async () => {
    const res = await request(env.appAs(env.B, CODES))
      .patch(`/v1/sanctions/${SANCTION_A}/post-sanction`)
      .set('If-Match', '"0"')
      .send({ mandateStatus: 'REGISTERED' });
    expect(res.status).toBe(404);

    const rows = await env.admin.query(`select mandate_status from app.sanction where id = $1`, [SANCTION_A]);
    expect(rows.rows[0].mandate_status).toBe('NOT_STARTED');
  });
});
