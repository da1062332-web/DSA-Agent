// TEST-SEC-001 cases for documents (owner: Prathamesh, MOD-DOC, task P4-07: API-DOC-010 POST /v1/document-versions/{id}/rescan and API-DOC-011
// POST /v1/document-versions/{id}/extraction). Tenant B holds every document permission and still must not scan again or read a tenant A file,
// and nothing about it may change. Tenant A reaches its own version as a control (with no scanner and no text-reading connection configured in
// this environment it answers 503, not 404), so a 404 for B cannot be a route that is simply broken. No vendor and no scanner is ever called.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

const DOCS: PermissionCode[] = [
  ...ALL_ADMIN,
  'document.upload',
  'document.view',
  'document.download',
  'document.review',
  'application.read',
];
const SHA = 'c'.repeat(64);

let env: IsolationEnv;
beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by) values ('cust_isodoc_a1', $1, 'INDIVIDUAL', 'Isolation Customer', $2, $3, $3)`,
    [a.tenantId, a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ('app_isodoc_a1', $1, $2, 'cust_isodoc_a1', 'PL', 300000, 'SALARIED', 'DRAFT', $3, $3, $3)`,
    [a.tenantId, a.branchId, a.userIds[0]],
  );
  // A document and a clean version, without the checklist item they would normally rest on (not under test).
  await q('set session_replication_role = replica', []);
  await q(
    `insert into app.document (id, tenant_id, owner_type, owner_id, application_id, document_type_code, created_by, updated_by) values ('doc_isodoc_a1', $1, 'PARTY', 'party_x', 'app_isodoc_a1', 'PAN_CARD', $2, $2)`,
    [a.tenantId, a.userIds[0]],
  );
  await q(
    `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes, detected_mime, scan_status, uploaded_by, uploaded_via)
     values ('dvr_isodoc_a1', $1, 'doc_isodoc_a1', 1, $2, 'pan.png', $3, 100, 'image/png', 'CLEAN', $4, 'STAFF')`,
    [a.tenantId, `${a.tenantId}/iso-object`, SHA, a.userIds[0]],
  );
  await q('set session_replication_role = origin', []);
});
afterAll(async () => {
  await env?.stop();
});

const asB = () => request(env.appAs(env.B, DOCS));
const asA = () => request(env.appAs(env.A, DOCS));
const versionState = async () =>
  (
    await env.admin.query(
      `select scan_status, object_key, review_status, to_jsonb(document_version) ->> 'extracted' as extracted from app.document_version where id = 'dvr_isodoc_a1'`,
    )
  ).rows[0];

describe('TEST-SEC-001 documents: tenants never cross on re-scan and reading', () => {
  it('API-DOC-010: tenant B cannot scan a tenant A version again (404, not 403), nothing changes, and no audit event is written', async () => {
    const before = await versionState();
    const res = await asB()
      .post('/v1/document-versions/dvr_isodoc_a1/rescan')
      .set('Idempotency-Key', 'idem_isodoc_b_rescan')
      .send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain(env.A.tenantId);
    expect(res.text).not.toContain('iso-object');
    expect(await versionState()).toEqual(before);
    const written = await env.admin.query(
      `select count(*)::int as n from app.audit_event where entity_id = 'dvr_isodoc_a1'`,
    );
    expect(written.rows[0].n).toBe(0);
  });

  it('API-DOC-010: control: tenant A reaches its own version (no malware scanner here, so 503 and not 404)', async () => {
    const res = await asA()
      .post('/v1/document-versions/dvr_isodoc_a1/rescan')
      .set('Idempotency-Key', 'idem_isodoc_a_rescan')
      .send({});
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('API-DOC-011: tenant B cannot read a tenant A file (404, not 403), and no vendor is asked', async () => {
    const before = await versionState();
    const res = await asB()
      .post('/v1/document-versions/dvr_isodoc_a1/extraction')
      .set('Idempotency-Key', 'idem_isodoc_b_extract')
      .send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain(env.A.tenantId);
    expect(await versionState()).toEqual(before);
  });

  it('API-DOC-011: control: tenant A reaches its own version (reading is not set up here, so 503 and not 404)', async () => {
    const res = await asA()
      .post('/v1/document-versions/dvr_isodoc_a1/extraction')
      .set('Idempotency-Key', 'idem_isodoc_a_extract')
      .send({});
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it("tenant B's own document list and a document of tenant A never meet: B cannot read A's document resource either", async () => {
    const res = await asB().get('/v1/documents/doc_isodoc_a1');
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('dvr_isodoc_a1');
  });
});
