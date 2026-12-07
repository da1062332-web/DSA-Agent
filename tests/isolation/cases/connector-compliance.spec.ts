// TEST-SEC-001 cases for connector compliance (CON-POST-CONNECTORS-BY-ID-COMPLIANCE-RECORDS, CON-GET-CONNECTORS-BY-ID-COMPLIANCE,
// CON-GET-CONNECTORS-DSA-LIST; RBI 101F/101D/101B/101C, migration 0172). Tenant B holds every connector and admin permission and can
// neither read nor add to tenant A's connector compliance, and tenant A's connector never appears in tenant B's DSA list.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();
const codes: PermissionCode[] = [...ALL_ADMIN, 'connector.read', 'connector.manage', 'connector.read_all'];
const undertaking = {
  kind: 'UNDERTAKING',
  documentVersion: 'DSA-UNDERTAKING-V1',
  signedOn: '2026-12-01',
  evidenceRef: 'synthetic-undertaking-iso',
};

beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ('con_iso_cc_a', $1, 'INDIVIDUAL', 'Synthetic Compliance Iso Partner', 'Synthetic Person', '+919876500951', $2,
             'cc-a@iso.example.com', $3, $4, $5, 'XXXXX1234X', $6, $7, 'PENDING_VERIFICATION', 'iso', 'iso')`,
    [
      env.A.tenantId,
      h('m-cc-a'),
      h('e-cc-a'),
      Buffer.from('synthetic'),
      h('p-cc-a'),
      env.A.branchId,
      env.A.userIds[0],
    ],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 connector compliance: tenants never cross', () => {
  it('CON-POST-CONNECTORS-BY-ID-COMPLIANCE-RECORDS: tenant B cannot add a record to tenant A’s connector', async () => {
    const other = await request(env.appAs(env.B, codes))
      .post('/v1/connectors/con_iso_cc_a/compliance-records')
      .set('Idempotency-Key', 'iso-cc-b-0001')
      .send(undertaking);
    expect(other.status).toBe(404);
    const written = await env.admin.query(
      `select count(*)::int as n from app.connector_compliance_record where connector_id = 'con_iso_cc_a'`,
    );
    expect(written.rows[0].n).toBe(0);
  });

  it('CON-GET-CONNECTORS-BY-ID-COMPLIANCE and CON-GET-CONNECTORS-DSA-LIST: tenant A’s records are unknown in tenant B', async () => {
    const own = await request(env.appAs(env.A, codes))
      .post('/v1/connectors/con_iso_cc_a/compliance-records')
      .set('Idempotency-Key', 'iso-cc-a-0001')
      .send(undertaking);
    expect(own.status).toBe(201);
    expect(
      (await request(env.appAs(env.A, codes)).get('/v1/connectors/con_iso_cc_a/compliance')).status,
    ).toBe(200);
    expect(
      (await request(env.appAs(env.B, codes)).get('/v1/connectors/con_iso_cc_a/compliance')).status,
    ).toBe(404);

    const listA = await request(env.appAs(env.A, codes)).get('/v1/connectors/dsa-list');
    expect(listA.body.data.map((r: { connectorId: string }) => r.connectorId)).toContain('con_iso_cc_a');
    const listB = await request(env.appAs(env.B, codes)).get('/v1/connectors/dsa-list');
    expect(listB.status).toBe(200);
    expect(listB.body.data.map((r: { connectorId: string }) => r.connectorId)).not.toContain('con_iso_cc_a');
  });
});
