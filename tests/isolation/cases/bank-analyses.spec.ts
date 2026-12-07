// TEST-SEC-001 cases for bank-statement analysis (owner: Vaibhav, task P4-15, migration 0106). A tenant B principal holding both
// bank_analysis permissions must not run or read an analysis on a tenant A application: each answers 404 and tenant A's row is
// unchanged. Tenant B cannot point at tenant A statement versions from its own application either. The full behaviour is in
// apps/api/test/bank-analysis.int.spec.ts.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const APP_A = 'app_iso_bsa_a1';
const APP_B = 'app_iso_bsa_b1';
const DVR_A = 'dvr_isobsaa1';
const BSA_A = 'bsa_iso_bsa_a1';
const CODES: PermissionCode[] = ['bank_analysis.run', 'bank_analysis.read'];

async function application(t: IsolationEnv['A'], appId: string, customerId: string) {
  await env.admin.query(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Isolation Borrower', $3, $4, $4)`,
    [customerId, t.tenantId, t.branchId, t.userIds[0]],
  );
  await env.admin.query(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount,
        applicant_type, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'HL', 3750000.00, 'SALARIED', $5, $5, $5)`,
    [appId, t.tenantId, t.branchId, customerId, t.userIds[0]],
  );
  await env.admin.query(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
     values ($1, $2, 'CUSTOMER', $3, 'BANK_STATEMENT_ANALYSIS', 'N-2026.1', 'IN_PERSON', $4, now())`,
    [`cns_${appId}`, t.tenantId, customerId, t.userIds[0]],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  await application(env.A, APP_A, 'cust_iso_bsa_a1');
  await application(env.B, APP_B, 'cust_iso_bsa_b1');
  await env.admin.query(
    `insert into app.document (id, tenant_id, owner_type, owner_id, application_id, document_type_code, created_by, updated_by)
     values ('doc_iso_bsa_a1', $1, 'APPLICATION', $2, $2, 'BANK_STATEMENT', $3, $3)`,
    [a.tenantId, APP_A, a.userIds[0]],
  );
  await env.admin.query(
    `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes,
        detected_mime, scan_status, uploaded_by, uploaded_via)
     values ($1, $2, 'doc_iso_bsa_a1', 1, 'k/iso', 'statement.pdf', repeat('a', 64), 1024, 'application/pdf', 'CLEAN', $3, 'STAFF')`,
    [DVR_A, a.tenantId, a.userIds[0]],
  );
  await env.admin.query(
    `insert into app.bank_statement_analysis (id, tenant_id, application_id, document_version_ids, consent_record_id, vendor,
        vendor_reference, status, submitted_at, created_by, updated_by)
     values ($1, $2, $3, ARRAY[$4], $5, 'MOCK_BANKING', 'mbk_iso_a1', 'SUBMITTED', now(), $6, $6)`,
    [BSA_A, a.tenantId, APP_A, DVR_A, `cns_${APP_A}`, a.userIds[0]],
  );
});
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 bank-statement analysis: tenants never cross', () => {
  it('API-APP-BANK-001/002: tenant B cannot run or read an analysis on a tenant A application (404), and the row is unchanged', async () => {
    const own = await request(env.appAs(env.A, CODES)).get(`/v1/applications/${APP_A}/bank-analyses/latest`);
    expect(own.status).toBe(200);
    expect(own.body.id).toBe(BSA_A);

    const b = env.appAs(env.B, CODES);
    expect((await request(b).get(`/v1/applications/${APP_A}/bank-analyses/latest`)).status).toBe(404);
    const run = await request(b)
      .post(`/v1/applications/${APP_A}/bank-analyses`)
      .set('Idempotency-Key', 'iso_bsa_hostile_01')
      .send({ documentVersionIds: [DVR_A] });
    expect(run.status).toBe(404);

    const rows = await env.admin.query(
      `select id, status, lock_version from app.bank_statement_analysis where tenant_id = $1`,
      [env.A.tenantId],
    );
    expect(rows.rows).toEqual([{ id: BSA_A, status: 'SUBMITTED', lock_version: 0 }]);
  });

  it('API-APP-BANK-001: tenant B cannot analyse tenant A statement versions from its own application (422 NOT_ON_APPLICATION)', async () => {
    const res = await request(env.appAs(env.B, CODES))
      .post(`/v1/applications/${APP_B}/bank-analyses`)
      .set('Idempotency-Key', 'iso_bsa_hostile_02')
      .send({ documentVersionIds: [DVR_A] });
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].issue).toBe('NOT_ON_APPLICATION');
    const b = await env.admin.query(
      `select count(*)::int as n from app.bank_statement_analysis where tenant_id = $1`,
      [env.B.tenantId],
    );
    expect(b.rows[0].n).toBe(0);
  });
});
