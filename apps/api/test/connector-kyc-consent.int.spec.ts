// Connector KYC through the API against a real database (owner decision 2026-12-07, option A; migration 0169; TEST-CKYC). Staff record
// the connector's KYC consent, record the KYC check (a verification with subject CONNECTOR) against it, and a second user activates the
// connector on that check. Synthetic data only.
import crypto from 'node:crypto';
import type { PermissionCode, Principal } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { seedActivationCompliance } from './support/connector-compliance';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const RECORDER = 'usr_ck_recorder';
const ACTIVATOR = 'usr_ck_activator';
const CK_A = 'con_ck_a'; // the whole journey
const CK_B = 'con_ck_b'; // has no consent of its own
const CK_C = 'con_ck_c'; // its consent has expired
const CK_T = 'con_ck_terminated';
const CUST = 'cust_ck_1';
// Consent ids are checked for their ULID shape before anything else.
const ulid = (n: string) => `01JZ${'0'.repeat(21)}${n}`;
const CUST_CONSENT = `cnst_${ulid('1')}`;
const EXPIRED_CONSENT = `cnst_${ulid('2')}`;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

const as = (id: string, grants: PermissionCode[], overrides: Partial<Principal> = {}) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: grants.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
        ...overrides,
      }),
    ),
  });
const STAFF: PermissionCode[] = [
  'connector.manage',
  'connector.read',
  'verification.perform',
  'verification.read',
];
const recorder = () => as(RECORDER, STAFF);
const activator = () => as(ACTIVATOR, STAFF);

const consentBody = {
  noticeVersion: 'con-kyc-v1',
  channel: 'DOCUMENT',
  evidenceRef: 'synthetic-onboarding-pack-ck',
};
const recordConsent = (connectorId: string, key: string, body: object = consentBody) =>
  request(recorder())
    .post(`/v1/connectors/${connectorId}/kyc-consent`)
    .set('Idempotency-Key', key)
    .send(body);
const recordCheck = (connectorId: string, consentRecordId: string, key: string, result = 'VERIFIED') =>
  request(recorder())
    .post('/v1/verifications')
    .set('Idempotency-Key', key)
    .send({
      subjectType: 'CONNECTOR',
      subjectId: connectorId,
      checkType: 'PAN',
      method: 'MANUAL',
      purpose: 'KYC',
      consentRecordId,
      result,
      minimalResult: { statusDescription: 'PAN card seen and matched', maskedIdentifier: 'XXXXX1234X' },
      evidenceRef: 'synthetic-pan-copy-ck',
    });

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $2, 'sub-ck-rec', 'ckrec@ck.example.com', 'KYC Recorder', $3, 'iso', 'iso'),
            ($4, $2, 'sub-ck-act', 'ckact@ck.example.com', 'KYC Activator', $3, 'iso', 'iso')`,
    [RECORDER, a.tenantId, a.branchId, ACTIVATOR],
  );
  const connector = (id: string, n: number, status = 'PENDING_VERIFICATION') =>
    q(
      `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                  encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                  created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Contact', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, $12, 'iso', 'iso')`,
      [
        id,
        a.tenantId,
        `Synthetic KYC Partner ${n}`,
        `+91987650600${n}`,
        h(`m-${id}`),
        `${id}@ck.example.com`,
        h(`e-${id}`),
        Buffer.from('synthetic'),
        h(`p-${id}`),
        a.branchId,
        RECORDER,
        status,
      ],
    );
  await connector(CK_A, 1);
  await connector(CK_B, 2);
  await connector(CK_C, 3);
  await connector(CK_T, 4, 'TERMINATED');
  // RBI 101F (migration 0173): activation also needs a signed undertaking and an agreement in force.
  await seedActivationCompliance(env.admin, env.A.tenantId, CK_A);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'KYC Customer', $3, $4, $4)`,
    [CUST, a.tenantId, a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel,
                                     captured_by, captured_at, status)
     values ($1, $2, 'CUSTOMER', $3, 'VERIFICATION_CHECK', 'pt_ck', 'PORTAL-V1', 'OTP', $4, now(), 'ACTIVE')`,
    [CUST_CONSENT, a.tenantId, CUST, RECORDER],
  );
  // CK_C gave a consent that has since expired; it is still ACTIVE in the table.
  await q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, connector_id, purpose, purpose_target, notice_version,
                                     channel, captured_by, captured_at, status, expires_at)
     values ($4, $1, 'CONNECTOR', $2, $2, 'VERIFICATION_CHECK', 'CONNECTOR_KYC', 'CON-KYC-V0', 'DOCUMENT', $3,
             now() - interval '400 days', 'ACTIVE', now() - interval '1 day')`,
    [a.tenantId, CK_C, RECORDER, EXPIRED_CONSENT],
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('connector KYC consent and check (TEST-CKYC)', () => {
  let consentId = '';

  it('TEST-CKYC-01 staff record the connector KYC consent: subject CONNECTOR, audit and outbox in the same transaction', async () => {
    const res = await recordConsent(CK_A, 'ck_consent_a_0001');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      connectorId: CK_A,
      noticeVersion: 'CON-KYC-V1',
      channel: 'DOCUMENT',
      capturedBy: RECORDER,
    });
    consentId = res.body.consentId;
    const row = await env.admin.query(
      `select subject_type, subject_id, connector_id, purpose, purpose_target, status from app.consent_record where id = $1`,
      [consentId],
    );
    expect(row.rows[0]).toEqual({
      subject_type: 'CONNECTOR',
      subject_id: CK_A,
      connector_id: CK_A,
      purpose: 'VERIFICATION_CHECK',
      purpose_target: 'CONNECTOR_KYC',
      status: 'ACTIVE',
    });
    const audit = await env.admin.query(
      `select count(*)::int as n from app.audit_event where entity_id = $1 and action = 'consent.granted'`,
      [consentId],
    );
    expect(audit.rows[0].n).toBe(1);
    const outbox = await env.admin.query(
      `select subject_type, subject_id from app.outbox_event where event_type = 'consent.granted' and payload->>'consentId' = $1`,
      [consentId],
    );
    expect(outbox.rows).toEqual([{ subject_type: 'CONNECTOR', subject_id: CK_A }]);

    const read = await request(recorder()).get(`/v1/connectors/${CK_A}/kyc-consent`);
    expect(read.status).toBe(200);
    expect(read.body.consentId).toBe(consentId);
  });

  it('TEST-CKYC-02 a replay returns the same consent; a second consent while one is active is refused', async () => {
    const replay = await recordConsent(CK_A, 'ck_consent_a_0001');
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.consentId).toBe(consentId);
    const second = await recordConsent(CK_A, 'ck_consent_a_0002');
    expect(second.status).toBe(409);
    expect(second.body.error.details?.[0]).toMatchObject({ issue: 'CONSENT_ALREADY_ACTIVE' });
  });

  it('TEST-CKYC-03 the KYC check is recorded against the consent and names its connector; the recorder cannot activate on it', async () => {
    const check = await recordCheck(CK_A, consentId, 'ck_check_a_0001');
    expect(check.status, JSON.stringify(check.body)).toBe(201);
    expect(check.body).toMatchObject({ subjectType: 'CONNECTOR', subjectId: CK_A, result: 'VERIFIED' });
    const row = await env.admin.query(`select connector_id from app.verification where id = $1`, [
      check.body.id,
    ]);
    expect(row.rows[0].connector_id).toBe(CK_A);

    const own = await request(recorder())
      .post(`/v1/connectors/${CK_A}/activation`)
      .set('Idempotency-Key', 'ck_activate_a_0001')
      .set('If-Match', '"0"')
      .send({ verificationId: check.body.id });
    expect(own.status, JSON.stringify(own.body)).toBe(403);
    expect(own.body.error.code).toBe('SOD_VIOLATION');

    const res = await request(activator())
      .post(`/v1/connectors/${CK_A}/activation`)
      .set('Idempotency-Key', 'ck_activate_a_0002')
      .set('If-Match', '"0"')
      .send({ verificationId: check.body.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('ACTIVE');
  });

  it('TEST-CKYC-04 a check of a connector needs that connector’s own consent: not another connector’s, not a customer’s', async () => {
    const otherConnector = await recordCheck(CK_B, consentId, 'ck_check_b_0001');
    expect(otherConnector.status).toBe(422);
    expect(otherConnector.body.error.details?.[0]).toMatchObject({ issue: 'CONSENT_SUBJECT_MISMATCH' });
    const customer = await recordCheck(CK_B, CUST_CONSENT, 'ck_check_b_0002');
    expect(customer.status).toBe(422);
    expect(customer.body.error.details?.[0]).toMatchObject({ issue: 'CONSENT_SUBJECT_MISMATCH' });
    const none = await env.admin.query(
      `select count(*)::int as n from app.verification where subject_id = $1`,
      [CK_B],
    );
    expect(none.rows[0].n).toBe(0);
    const read = await request(recorder()).get(`/v1/connectors/${CK_B}/kyc-consent`);
    expect(read.status).toBe(404);
  });

  it('TEST-CKYC-05 an expired consent does not count and is replaced by a new one; it is withdrawn, never deleted', async () => {
    const before = await request(recorder()).get(`/v1/connectors/${CK_C}/kyc-consent`);
    expect(before.status).toBe(404);
    const expiredCheck = await recordCheck(CK_C, EXPIRED_CONSENT, 'ck_check_c_0001');
    expect(expiredCheck.status).toBe(422);
    expect(expiredCheck.body.error.code).toBe('CONSENT_REQUIRED');

    const res = await recordConsent(CK_C, 'ck_consent_c_0001');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const old = await env.admin.query(`select status, withdrawn_by from app.consent_record where id = $1`, [
      EXPIRED_CONSENT,
    ]);
    expect(old.rows[0]).toEqual({ status: 'WITHDRAWN', withdrawn_by: RECORDER });
  });

  it('TEST-CKYC-06 refusals: a terminated connector, bad input, no connector.manage, a connector outside the caller’s view', async () => {
    const terminated = await recordConsent(CK_T, 'ck_consent_t_0001');
    expect(terminated.status).toBe(409);
    expect(terminated.body.error.details?.[0]).toMatchObject({ issue: 'CONNECTOR_TERMINATED' });

    const pan = await recordConsent(CK_B, 'ck_consent_b_0001', {
      ...consentBody,
      evidenceRef: 'pan ABCDE1234F',
    });
    expect(pan.status).toBe(422);
    const extra = await recordConsent(CK_B, 'ck_consent_b_0002', { ...consentBody, aadhaar: '1234' });
    expect(extra.status).toBe(422);

    const readOnly = await request(as('usr_ck_reader', ['connector.read']))
      .post(`/v1/connectors/${CK_B}/kyc-consent`)
      .set('Idempotency-Key', 'ck_consent_b_0003')
      .send(consentBody);
    expect(readOnly.status).toBe(403);
    // connector.read alone sees only the connectors it owns the relationship of: CK_B is the recorder's.
    const notMine = await request(as('usr_ck_reader', ['connector.read'])).get(
      `/v1/connectors/${CK_A}/kyc-consent`,
    );
    expect(notMine.status).toBe(404);
    const written = await env.admin.query(
      `select count(*)::int as n from app.consent_record where connector_id = $1`,
      [CK_B],
    );
    expect(written.rows[0].n).toBe(0);
  });

  it('TEST-CKYC-07 the database refuses a connector consent that names another connector, carries another purpose, or a customer one naming a connector', async () => {
    const insert = (
      id: string,
      subjectType: string,
      subjectId: string,
      connectorId: string | null,
      purpose = 'VERIFICATION_CHECK',
    ) =>
      env.admin.query(
        `insert into app.consent_record (id, tenant_id, subject_type, subject_id, connector_id, purpose, purpose_target, notice_version,
                                         channel, captured_by, captured_at, status)
         values ($1, $2, $3, $4, $5, $6, 'CONNECTOR_KYC', 'CON-KYC-V1', 'DOCUMENT', $7, now(), 'ACTIVE')`,
        [id, env.A.tenantId, subjectType, subjectId, connectorId, purpose, RECORDER],
      );
    await expect(insert('cnst_ck_bad_1', 'CONNECTOR', CK_B, CK_A)).rejects.toThrow(
      /consent_record_connector_subject_check/,
    );
    await expect(insert('cnst_ck_bad_2', 'CONNECTOR', CK_B, null)).rejects.toThrow(
      /consent_record_connector_subject_check/,
    );
    await expect(insert('cnst_ck_bad_3', 'CUSTOMER', CUST, CK_B)).rejects.toThrow(
      /consent_record_connector_subject_check/,
    );
    await expect(insert('cnst_ck_bad_4', 'CONNECTOR', CK_B, CK_B, 'MARKETING')).rejects.toThrow(
      /consent_record_connector_subject_check|consent_record_purpose/,
    );
    await expect(insert('cnst_ck_bad_5', 'CONNECTOR', 'con_ck_missing', 'con_ck_missing')).rejects.toThrow(
      /consent_record_connector_fk/,
    );
  });
  it('TEST-CKYC-08 whoever may activate (connector.manage) lists the connector’s own checks without verification.read; others are refused', async () => {
    // The tenant administrator holds connector.manage but no verification.read (migration 0104).
    const admin = as('usr_ck_admin', ['connector.manage', 'connector.read']);
    const res = await request(admin).get(`/v1/connectors/${CK_A}/kyc-checks`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const c of res.body.data) {
      expect(c).toMatchObject({
        subjectType: 'CONNECTOR',
        subjectId: CK_A,
        result: 'VERIFIED',
        checkType: 'PAN',
      });
      expect(Object.keys(c).sort()).toEqual([
        'checkType',
        'id',
        'minimalResult',
        'performedAt',
        'performedBy',
        'result',
        'subjectId',
        'subjectType',
        'validityExpiresAt',
      ]);
    }
    // The route returns what activation accepts: the listed check activates the connector for a second user.
    expect(res.body.data[0].performedBy).toBe(RECORDER);

    // Another connector has no check of its own, and none of CK_A's is listed on it.
    const none = await request(admin).get(`/v1/connectors/${CK_B}/kyc-checks`);
    expect(none.status).toBe(200);
    expect(none.body.data).toEqual([]);

    // verification.read without connector.manage is not enough here (the general list serves that), and an unknown connector is 404.
    const readOnly = await request(as('usr_ck_reader', ['connector.read', 'verification.read'])).get(
      `/v1/connectors/${CK_A}/kyc-checks`,
    );
    expect(readOnly.status).toBe(403);
    const missing = await request(admin).get('/v1/connectors/con_ck_missing/kyc-checks');
    expect(missing.status).toBe(404);
  });
});
