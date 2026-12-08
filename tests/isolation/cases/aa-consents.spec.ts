// TEST-SEC-001 cases for Account Aggregator consent (task F-08, migration 0179): API-APP-AA-001 and API-APP-AA-002. A tenant B principal
// holding both bank_analysis permissions can neither raise nor read a request on a tenant A application (404), and a consent status
// applied in tenant B never reaches tenant A's request even when it names tenant A's consent handle. The full behaviour is in
// apps/api/test/aa-consent.int.spec.ts.
import type { PermissionCode, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAaConsentEvent } from '../../../apps/api/src/modules/origination/applications/aa-consents';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const APP_A = 'app_iso_aac_a1';
const AAC_A = 'aac_01JISOAACA00000000000001';
const HANDLE_A = 'maa_iso_handle_a1';
const CODES: PermissionCode[] = ['bank_analysis.run', 'bank_analysis.read'];

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ('cust_iso_aac_a1', $1, 'INDIVIDUAL', 'Isolation Borrower', $2, $3, $3)`,
    [a.tenantId, a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                       sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, 'cust_iso_aac_a1', 'HL', 3750000.00, 'SALARIED', $4, $4, $4)`,
    [APP_A, a.tenantId, a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
     values ('cns_iso_aac_a1', $1, 'CUSTOMER', 'cust_iso_aac_a1', 'BANK_STATEMENT_AA', 'N-2026.1', 'IN_PERSON', $2, now())`,
    [a.tenantId, a.userIds[0]],
  );
  await q(
    `insert into app.aa_consent_request (id, tenant_id, application_id, customer_id, consent_record_id, vendor, vendor_ref, status,
                                         range_from, range_to, expires_at, created_by, updated_by)
     values ($1, $2, $3, 'cust_iso_aac_a1', 'cns_iso_aac_a1', 'MOCK_AA', $4, 'PENDING', '2026-05-01', '2026-10-31',
             now() + interval '7 days', 'iso', 'iso')`,
    [AAC_A, a.tenantId, APP_A, HANDLE_A],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const rowA = async () =>
  (await env.admin.query(`select status, lock_version from app.aa_consent_request where id = $1`, [AAC_A]))
    .rows[0];

describe('TEST-SEC-001 Account Aggregator consent: tenants never cross', () => {
  it('API-APP-AA-001/002: tenant B can neither raise nor read a request on a tenant A application (404)', async () => {
    const own = await request(env.appAs(env.A, CODES)).get(`/v1/applications/${APP_A}/aa-consents/latest`);
    expect(own.status).toBe(200);
    expect(own.body.id).toBe(AAC_A);

    const b = env.appAs(env.B, CODES);
    expect((await request(b).get(`/v1/applications/${APP_A}/aa-consents/latest`)).status).toBe(404);
    const raise = await request(b)
      .post(`/v1/applications/${APP_A}/aa-consents`)
      .set('Idempotency-Key', 'iso_aac_hostile_01')
      .send({ rangeFrom: '2026-05-01', rangeTo: '2026-10-31' });
    expect(raise.status).toBe(404);
    expect(await rowA()).toEqual({ status: 'PENDING', lock_version: 0 });
    const inB = await env.admin.query(
      `select count(*)::int as n from app.aa_consent_request where tenant_id = $1`,
      [env.B.tenantId],
    );
    expect(inB.rows[0].n).toBe(0);
  });

  it('a consent status applied in tenant B with tenant A’s handle finds nothing and changes nothing', async () => {
    const ctx: RequestContext = {
      principal: {
        kind: 'SERVICE',
        id: 'SYSTEM:iso',
        tenantId: env.B.tenantId,
        primaryBranchId: null,
        managedTeamMemberIds: [],
        queueIds: [],
        grants: [],
        authTime: null,
      },
      correlationId: 'corr_iso_aac',
      now: new Date(),
    };
    const result = await env.deps.txRunner.withTenantTx(ctx, (tx) =>
      applyAaConsentEvent(env.deps, tx, ctx, 'MOCK_AA', { vendorRef: HANDLE_A, status: 'APPROVED' }),
    );
    expect(result).toBe('UNKNOWN_REFERENCE');
    expect(await rowA()).toEqual({ status: 'PENDING', lock_version: 0 });
  });
});
