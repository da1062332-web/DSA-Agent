// TEST-SEC-001 cases for P4-03 dedupe depth (owner: Bhushan; migration 0115).
// API-DDP-001/002 and the customer subject of API-LEAD-008/009: tenant B holds lead.merge, lender_case.read and
// lender_case.update_status and still never reads tenant A's dedupe answers, never records one on tenant A's lender case, never lists
// tenant A's customer duplicate reviews and never decides one; tenant A's rows stay exactly as they were. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CASE_A = 'lc_ddp_a1';
const REVIEW_A = 'cdr_01JP403S0ZATE0NA0000000000';
const RESULT_A = 'ddr_01JP403S0ZATE0NA0000000000';
const codes: PermissionCode[] = ['lead.merge', 'lender_case.read', 'lender_case.update_status'];
const key = () => `iso_p403_${Math.random().toString(36).slice(2, 10)}`;

const reviewA = async () =>
  (
    await env.admin.query(
      `select status, reason, lock_version from app.customer_duplicate_review where id = $1`,
      [REVIEW_A],
    )
  ).rows[0];
const resultsOnA = async () =>
  Number(
    (
      await env.admin.query(`select count(*)::int as n from app.dedupe_result where lender_case_id = $1`, [
        CASE_A,
      ])
    ).rows[0]!.n,
  );

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  for (const id of ['cust_ddp_a1', 'cust_ddp_a2']) {
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', 'Synthetic Dedupe Customer', $3, $4, $4)`,
      [id, a.tenantId, a.branchId, u],
    );
  }
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ('lead_ddp_a1', $1, $2, 'Synthetic Dedupe Lead', '+919876500403', decode('0403', 'hex'), 'PL', 'PHONE', $3, $3, $3)`,
    [a.tenantId, a.branchId, u],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ('lnd_ddp_a1', $1, 'Dedupe Lender', 'NBFC', $2, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ('prd_ddp_a1', $1, 'lnd_ddp_a1', 'Dedupe Product', 'PL', '{SALARIED}', false, 'ACTIVE', $2, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ('prv_ddp_a1', $1, 'prd_ddp_a1', 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                  status, created_by, updated_by)
     values ('emp_ddp_a1', $1, $2, 'lnd_ddp_a1', 'DSA_DDP_A1', daterange(current_date - 30, current_date + 365), array['PL'],
             'ACTIVE', $3, $3)`,
    [a.tenantId, a.orgId, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, product_version_id,
                                       requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ('app_ddp_a1', $1, $2, 'cust_ddp_a1', 'lead_ddp_a1', 'PL', 'prv_ddp_a1', 300000, 'SALARIED',
             'DOCUMENTS_PENDING', $3, $3, $3)`,
    [a.tenantId, a.branchId, u],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no,
                                  status, created_by, updated_by)
     values ($1, $2, 'app_ddp_a1', 'lnd_ddp_a1', 'prv_ddp_a1', 'emp_ddp_a1', 1, 'DRAFT', $3, $3)`,
    [CASE_A, a.tenantId, u],
  );
  await q(
    `insert into app.dedupe_result (id, tenant_id, source, subject_type, subject_id, lender_case_id, lender_id, outcome,
                                    reference_masked, checked_at, recorded_by)
     values ($1, $2, 'LENDER', 'LENDER_CASE', $3, $3, 'lnd_ddp_a1', 'MATCH', '****7788', now(), $4)`,
    [RESULT_A, a.tenantId, CASE_A, u],
  );
  await q(
    `insert into app.customer_duplicate_review (id, tenant_id, left_customer_id, right_customer_id, match_reasons, pair_hash,
                                                created_by, updated_by)
     values ($1, $2, 'cust_ddp_a1', 'cust_ddp_a2', '{PAN}', $3, 'iso', 'iso')`,
    [REVIEW_A, a.tenantId, 'c'.repeat(64)],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 dedupe depth: tenants never cross', () => {
  it('API-DDP-002: tenant A reads its own deal matches; tenant B gets 404 and nothing echoed', async () => {
    const own = await request(env.appAs(env.A, codes)).get(`/v1/lender-cases/${CASE_A}/dedupe-results`);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.data.map((r: { id: string }) => r.id)).toEqual([RESULT_A]);
    const res = await request(env.appAs(env.B, codes)).get(`/v1/lender-cases/${CASE_A}/dedupe-results`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(RESULT_A);
    expect(JSON.stringify(res.body)).not.toContain('7788');
  });

  it('API-DDP-001: tenant B cannot record a dedupe answer on tenant A’s case (404, nothing stored)', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/lender-cases/${CASE_A}/dedupe-results`)
      .set('Idempotency-Key', key())
      .send({ outcome: 'NEGATIVE', lenderReference: 'BREF-0000-9999', note: 'Recorded by tenant B' });
    expect(res.status).toBe(404);
    expect(await resultsOnA()).toBe(1);
  });

  it('API-LEAD-008: tenant B lists none of tenant A’s customer duplicate reviews', async () => {
    for (const status of ['OPEN', 'CONFIRMED', 'DISMISSED']) {
      const res = await request(env.appAs(env.B, codes)).get(
        `/v1/duplicate-reviews?subject=CUSTOMER&status=${status}`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(JSON.stringify(res.body)).not.toContain(REVIEW_A);
    }
    const own = await request(env.appAs(env.A, codes)).get(
      '/v1/duplicate-reviews?subject=CUSTOMER&status=OPEN',
    );
    expect(own.body.data.map((r: { id: string }) => r.id)).toEqual([REVIEW_A]);
  });

  it('API-LEAD-009: tenant B cannot decide a tenant A customer review (404, unchanged)', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/duplicate-reviews/${REVIEW_A}/resolution`)
      .set('Idempotency-Key', key())
      .set('If-Match', '"0"')
      .send({ action: 'DISMISS', reason: 'Dismissed by tenant B' });
    expect(res.status).toBe(404);
    expect(await reviewA()).toEqual({ status: 'OPEN', reason: null, lock_version: 0 });
  });
});
