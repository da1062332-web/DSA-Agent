// TEST-SEC-001 cases for the fee disclosure and the KFS receipt (RBI 101N and KFS; migration 0174): API-APP-FDC-001/002 and
// SND-POST-/SND-GET-SANCTIONS-BY-ID-KFS-RECEIPTS. Tenant B holds every admin permission and can neither read nor record either for
// tenant A's application or sanction. Tenant A's own calls show the behaviour the cases rely on. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const SANCTION_A = 'snc_iso_fdc_a1';
const APP_A = 'app_fdc_a1';
// A ULID-shaped lender id: the request body checks the shape (IdSchema), so tenant B's refusal is the 404, not a 422.
const LENDER_A = 'lnd_01JZFDC00000000000000000A1';
const CODES: PermissionCode[] = [
  ...ALL_ADMIN,
  'sanction.read',
  'sanction.record',
  'lender_case.submit',
  'application.read',
];
const terms = { rateMinBps: 1050, rateMaxBps: 1400, processingFeeBps: 150 };
const today = () => new Date().toISOString().slice(0, 10);

/** The smallest chain that can carry a sanction: customer, lead, lender, product, empanelment, application, case. */
async function sanctionChain(t: IsolationEnv['A'], suffix: string, sanctionId: string) {
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  const u = t.userIds[0];
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Disclosure Borrower', $3, $4, $4)`,
    [`cust_fdc_${suffix}`, t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ($1, $2, $3, 'Disclosure Lead', $4, decode($5, 'hex'), 'PL', 'PHONE', $6, $6, $6)`,
    [
      `lead_fdc_${suffix}`,
      t.tenantId,
      t.branchId,
      suffix === 'a1' ? '+919876500191' : '+919876500192',
      suffix === 'a1' ? '000000000000000000000000000000d1' : '000000000000000000000000000000d2',
      u,
    ],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ($1, $2, 'Disclosure Lender', 'BANK', $3, $3)`,
    [`lnd_01JZFDC00000000000000000${suffix.toUpperCase()}`, t.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ($1, $2, $3, 'Disclosure Product', 'PL', '{SALARIED}', false, 'ACTIVE', $4, $4)`,
    [`prd_fdc_${suffix}`, t.tenantId, `lnd_01JZFDC00000000000000000${suffix.toUpperCase()}`, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $4)`,
    [`prv_fdc_${suffix}`, t.tenantId, `prd_fdc_${suffix}`, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                  status, created_by, updated_by)
     values ($1, $2, $3, $4, $5, daterange(current_date - 30, current_date + 365), array['PL'], 'ACTIVE', $6, $6)`,
    [
      `emp_fdc_${suffix}`,
      t.tenantId,
      t.orgId,
      `lnd_01JZFDC00000000000000000${suffix.toUpperCase()}`,
      `DSA_FDC_${suffix.toUpperCase()}`,
      u,
    ],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, product_version_id,
                                       requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, $5, 'PL', $6, 300000, 'SALARIED', 'DOCUMENTS_PENDING', $7, $7, $7)`,
    [
      `app_fdc_${suffix}`,
      t.tenantId,
      t.branchId,
      `cust_fdc_${suffix}`,
      `lead_fdc_${suffix}`,
      `prv_fdc_${suffix}`,
      u,
    ],
  );
  await q(
    // A case past PACKAGE_READY has to carry submitted_at and submission_channel (migration 0022's table CHECK).
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no,
                                  status, submitted_at, submission_channel, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, 1, 'SANCTIONED', now(), 'EMAIL', $7, $7)`,
    [
      `lc_fdc_${suffix}`,
      t.tenantId,
      `app_fdc_${suffix}`,
      `lnd_01JZFDC00000000000000000${suffix.toUpperCase()}`,
      `prv_fdc_${suffix}`,
      `emp_fdc_${suffix}`,
      u,
    ],
  );
  await q(
    `insert into app.sanction (id, tenant_id, lender_case_id, version, amount, tenure_months, rate_value, rate_type,
                               sanction_date, valid_until, created_by, updated_by)
     values ($1, $2, $3, 1, 300000, 36, 12.5, 'FIXED', current_date, current_date + 60, $4, $4)`,
    [sanctionId, t.tenantId, `lc_fdc_${suffix}`, u],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await sanctionChain(env.A, 'a1', SANCTION_A);
  await sanctionChain(env.B, 'b1', 'snc_iso_fdc_b1');
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 fee disclosure and KFS receipt: tenants never cross', () => {
  it('API-APP-FDC-001 and API-APP-FDC-002: tenant A records and lists; tenant B gets 404 and writes nothing', async () => {
    const other = await request(env.appAs(env.B, CODES))
      .post(`/v1/applications/${APP_A}/fee-disclosures`)
      .set('Idempotency-Key', 'iso-fdc-b-0001')
      .send({ lenderId: LENDER_A, channel: 'IN_PERSON', evidenceRef: 'synthetic-fee-sheet', terms });
    expect(other.status).toBe(404);
    const none = await env.admin.query(
      `select count(*)::int as n from app.fee_disclosure where application_id = $1`,
      [APP_A],
    );
    expect(none.rows[0].n).toBe(0);

    const own = await request(env.appAs(env.A, CODES))
      .post(`/v1/applications/${APP_A}/fee-disclosures`)
      .set('Idempotency-Key', 'iso-fdc-a-0001')
      .send({ lenderId: LENDER_A, channel: 'IN_PERSON', evidenceRef: 'synthetic-fee-sheet', terms });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    const listA = await request(env.appAs(env.A, CODES)).get(`/v1/applications/${APP_A}/fee-disclosures`);
    expect(listA.body.data.map((d: { id: string }) => d.id)).toEqual([own.body.id]);
    expect(
      (await request(env.appAs(env.B, CODES)).get(`/v1/applications/${APP_A}/fee-disclosures`)).status,
    ).toBe(404);
  });

  it('SND-POST-SANCTIONS-BY-ID-KFS-RECEIPTS and SND-GET-SANCTIONS-BY-ID-KFS-RECEIPTS: tenant A records and lists; tenant B gets 404', async () => {
    const body = {
      receivedOn: today(),
      channel: 'EMAIL',
      kfsReference: 'KFS-SYNTH-1',
      evidenceRef: 'synthetic-kfs-email',
    };
    const other = await request(env.appAs(env.B, CODES))
      .post(`/v1/sanctions/${SANCTION_A}/kfs-receipts`)
      .set('Idempotency-Key', 'iso-kfr-b-0001')
      .send(body);
    expect(other.status).toBe(404);

    const future = await request(env.appAs(env.A, CODES))
      .post(`/v1/sanctions/${SANCTION_A}/kfs-receipts`)
      .set('Idempotency-Key', 'iso-kfr-a-0000')
      .send({ ...body, receivedOn: '2099-01-01' });
    expect(future.status).toBe(422);
    expect(future.body.error.details?.[0]).toMatchObject({ field: 'receivedOn', issue: 'IN_FUTURE' });

    const own = await request(env.appAs(env.A, CODES))
      .post(`/v1/sanctions/${SANCTION_A}/kfs-receipts`)
      .set('Idempotency-Key', 'iso-kfr-a-0001')
      .send(body);
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect(own.body).toMatchObject({
      sanctionId: SANCTION_A,
      receivedOn: body.receivedOn,
      kfsReference: 'KFS-SYNTH-1',
    });
    const listA = await request(env.appAs(env.A, CODES)).get(`/v1/sanctions/${SANCTION_A}/kfs-receipts`);
    expect(listA.body.data.map((d: { id: string }) => d.id)).toEqual([own.body.id]);
    expect(
      (await request(env.appAs(env.B, CODES)).get(`/v1/sanctions/${SANCTION_A}/kfs-receipts`)).status,
    ).toBe(404);
    await expect(
      env.admin.query(`delete from app.kfs_receipt where id = $1`, [own.body.id]),
    ).rejects.toThrow();
  });
});
