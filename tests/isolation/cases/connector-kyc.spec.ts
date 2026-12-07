// TEST-SEC-001 cases for the connector KYC consent (CON-POST- and CON-GET-CONNECTORS-BY-ID-KYC-CONSENT; owner decision 2026-12-07,
// option A, migration 0169). Tenant B holds every connector and admin permission and can neither read tenant A's connector consent nor
// record one for tenant A's connector, and a verification of tenant A's connector cannot be recorded from tenant B.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();
const codes: PermissionCode[] = [...ALL_ADMIN, 'connector.read', 'connector.manage', 'verification.perform'];
const consentBody = {
  noticeVersion: 'CON-KYC-V1',
  channel: 'DOCUMENT',
  evidenceRef: 'synthetic-onboarding-pack-1',
};

beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ('con_iso_kyc_a', $1, 'INDIVIDUAL', 'Synthetic KYC Partner', 'Synthetic Person', '+919876500901', $2,
             'kyc-a@iso.example.com', $3, $4, $5, 'XXXXX1234X', $6, $7, 'PENDING_VERIFICATION', 'iso', 'iso')`,
    [
      env.A.tenantId,
      h('m-kyc-a'),
      h('e-kyc-a'),
      Buffer.from('synthetic'),
      h('p-kyc-a'),
      env.A.branchId,
      env.A.userIds[0],
    ],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 connector KYC consent: tenants never cross', () => {
  it('CON-POST-CONNECTORS-BY-ID-KYC-CONSENT: tenant B cannot record a consent for tenant A’s connector', async () => {
    const other = await request(env.appAs(env.B, codes))
      .post('/v1/connectors/con_iso_kyc_a/kyc-consent')
      .set('Idempotency-Key', 'iso-kyc-b-0001')
      .send(consentBody);
    expect(other.status).toBe(404);
    const written = await env.admin.query(
      `select count(*)::int as n from app.consent_record where connector_id = 'con_iso_kyc_a'`,
    );
    expect(written.rows[0].n).toBe(0);
  });

  it('CON-GET-CONNECTORS-BY-ID-KYC-CONSENT: tenant B finds tenant A’s consent unknown', async () => {
    const own = await request(env.appAs(env.A, codes))
      .post('/v1/connectors/con_iso_kyc_a/kyc-consent')
      .set('Idempotency-Key', 'iso-kyc-a-0001')
      .send(consentBody);
    expect(own.status).toBe(201);
    const read = await request(env.appAs(env.A, codes)).get('/v1/connectors/con_iso_kyc_a/kyc-consent');
    expect(read.status).toBe(200);
    expect(read.body.consentId).toBe(own.body.consentId);
    const other = await request(env.appAs(env.B, codes)).get('/v1/connectors/con_iso_kyc_a/kyc-consent');
    expect(other.status).toBe(404);

    // Tenant B cannot use tenant A's consent for a check of tenant A's connector: the consent is unknown in tenant B.
    const check = await request(env.appAs(env.B, codes))
      .post('/v1/verifications')
      .set('Idempotency-Key', 'iso-kyc-b-0002')
      .send({
        subjectType: 'CONNECTOR',
        subjectId: 'con_iso_kyc_a',
        checkType: 'PAN',
        method: 'MANUAL',
        purpose: 'KYC',
        consentRecordId: own.body.consentId,
        result: 'VERIFIED',
        minimalResult: { statusDescription: 'Synthetic PAN seen', maskedIdentifier: 'XXXXX1234X' },
        evidenceRef: 'synthetic-pan-copy-1',
      });
    expect(check.status).toBe(404);
  });

  it('CON-GET-CONNECTORS-BY-ID-KYC-CHECKS: tenant B finds tenant A’s connector unknown', async () => {
    const own = await request(env.appAs(env.A, codes)).get('/v1/connectors/con_iso_kyc_a/kyc-checks');
    expect(own.status).toBe(200);
    const other = await request(env.appAs(env.B, codes)).get('/v1/connectors/con_iso_kyc_a/kyc-checks');
    expect(other.status).toBe(404);
  });
});
