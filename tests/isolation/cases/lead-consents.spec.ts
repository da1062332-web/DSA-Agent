// TEST-SEC-001 case for GET /v1/leads/{id}/consents (API-LEAD-CONSENTS-001; Step 6, 2026-12-08). Tenant A lists its lead's consents;
// tenant B, holding every lead and admin permission, finds the lead unknown (404) and sees none of its consents.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const LEAD_A = 'lead_iso_lcn_a1';
const CODES: PermissionCode[] = [...ALL_ADMIN, 'lead.read', 'consent.record'];

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const u = a.userIds[0];
  await env.admin.query(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ($1, $2, $3, 'Consent Lead', '+919876500291', decode('000000000000000000000000000000e1', 'hex'), 'PL', 'PHONE', $4, $4, $4)`,
    [LEAD_A, a.tenantId, a.branchId, u],
  );
  await env.admin.query(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel,
                                     captured_by, captured_at, status)
     values ('cnst_iso_lcn_a1', $1, 'LEAD', $2, 'VERIFICATION_CHECK', 'CIBIL', 'LEAD-V1', 'IN_PERSON', $3, now(), 'ACTIVE')`,
    [a.tenantId, LEAD_A, u],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 lead consents: tenants never cross', () => {
  it('API-LEAD-CONSENTS-001: tenant A lists its lead consent; tenant B gets 404', async () => {
    const own = await request(env.appAs(env.A, CODES)).get(`/v1/leads/${LEAD_A}/consents`);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.data).toEqual([
      expect.objectContaining({
        id: 'cnst_iso_lcn_a1',
        subjectType: 'LEAD',
        subjectId: LEAD_A,
        purpose: 'VERIFICATION_CHECK',
      }),
    ]);
    const other = await request(env.appAs(env.B, CODES)).get(`/v1/leads/${LEAD_A}/consents`);
    expect(other.status).toBe(404);
    expect(JSON.stringify(other.body)).not.toContain('cnst_iso_lcn_a1');
  });
});
