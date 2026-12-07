// Connector compliance (RBI NBFC RBC Second Amendment Directions 2026: 101F undertaking, 101D certification, 101B training, 101C DSA
// list; migration 0173) against a real database (TEST-CCOMP). Activation needs a signed undertaking and an agreement in force, on top of
// the VERIFIED KYC check of the connector. Synthetic data only.
import crypto from 'node:crypto';
import type { PermissionCode, Principal } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const MANAGER = 'usr_cc_mgr';
const CC_A = 'con_cc_a'; // the whole journey
const CC_B = 'con_cc_b'; // another connector, for the DSA list
const CC_T = 'con_cc_t'; // terminated
const CUST = 'cust_cc_1';
const CONSENT = 'cns_cc_1';
const V_A = `ver_01JZ${'0'.repeat(21)}7`;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();
const dayOffset = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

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
// The KYC check was recorded by MANAGER, so activation is done by a second manager (FIN-05).
const manager = () => as('usr_cc_activator', ['connector.manage', 'connector.read']);
const reader = () => as('usr_cc_reader', ['connector.read']);

const record = (connectorId: string, body: Record<string, unknown>, key: string) =>
  request(manager())
    .post(`/v1/connectors/${connectorId}/compliance-records`)
    .set('Idempotency-Key', key)
    .send(body);
const summary = (connectorId: string) => request(manager()).get(`/v1/connectors/${connectorId}/compliance`);
const activate = (key: string) =>
  request(manager())
    .post(`/v1/connectors/${CC_A}/activation`)
    .set('Idempotency-Key', key)
    .set('If-Match', '"0"')
    .send({ verificationId: V_A });
const statusOf = async (id: string) =>
  (await env.admin.query(`select status from app.connector where id = $1`, [id])).rows[0].status;

const UNDERTAKING = {
  kind: 'UNDERTAKING',
  documentVersion: 'dsa-undertaking-v1',
  signedOn: dayOffset(-2),
  evidenceRef: 'synthetic-undertaking-scan-a',
};

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $2, 'sub-cc-mgr', 'ccmgr@cc.example.com', 'Compliance Manager', $3, 'iso', 'iso')`,
    [MANAGER, a.tenantId, a.branchId],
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
        `Synthetic Compliance Partner ${n}`,
        `+91987650700${n}`,
        h(`m-${id}`),
        `${id}@cc.example.com`,
        h(`e-${id}`),
        Buffer.from('synthetic'),
        h(`p-${id}`),
        a.branchId,
        MANAGER,
        status,
      ],
    );
  await connector(CC_A, 1);
  await connector(CC_B, 2);
  await connector(CC_T, 3, 'TERMINATED');
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Compliance Customer', $3, $4, $4)`,
    [CUST, a.tenantId, a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel,
                                     captured_by, captured_at, status)
     values ($1, $2, 'CUSTOMER', $3, 'VERIFICATION_CHECK', 'pt_cc', 'PORTAL-V1', 'OTP', $4, now(), 'ACTIVE')`,
    [CONSENT, a.tenantId, CUST, MANAGER],
  );
  await q(
    `insert into app.verification (id, tenant_id, subject_type, subject_id, check_type, method, purpose, consent_record_id, result,
                                   minimal_result, evidence_ref, performed_by, performed_at, connector_id)
     values ($1, $2, 'CONNECTOR', $3, 'PAN', 'MANUAL', 'KYC', $4, 'VERIFIED', '{}', 'evidence-ref', $5, now(), $3)`,
    [V_A, a.tenantId, CC_A, CONSENT, MANAGER],
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('connector compliance (TEST-CCOMP)', () => {
  it('TEST-CCOMP-01 a new connector lacks everything, and activation on a VERIFIED check is refused until the undertaking and an agreement exist', async () => {
    const s = await summary(CC_A);
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({
      connectorId: CC_A,
      undertaking: null,
      certification: null,
      training: null,
      activeAgreement: null,
      gaps: ['UNDERTAKING', 'ACTIVE_AGREEMENT', 'CERTIFICATION', 'TRAINING'],
      activationBlockers: ['UNDERTAKING', 'ACTIVE_AGREEMENT'],
      history: [],
    });
    const res = await activate('cc_act_000001');
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    expect(res.body.error.message).toMatch(/RBI 101F/);
    expect(res.body.error.details).toEqual([
      { field: 'undertaking', issue: 'UNDERTAKING_MISSING' },
      { field: 'agreement', issue: 'NO_ACTIVE_AGREEMENT' },
    ]);
    expect(await statusOf(CC_A)).toBe('PENDING_VERIFICATION');
  });

  it('TEST-CCOMP-02 the signed undertaking is recorded once per key, audited, and leaves only the agreement blocking', async () => {
    const res = await record(CC_A, UNDERTAKING, 'cc_rec_000001');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      connectorId: CC_A,
      kind: 'UNDERTAKING',
      documentVersion: 'DSA-UNDERTAKING-V1',
      signedOn: UNDERTAKING.signedOn,
      certificationType: null,
      evidenceRef: 'synthetic-undertaking-scan-a',
      recordedBy: 'usr_cc_activator',
    });
    expect(res.body.id).toMatch(/^ccr_/);
    const replay = await record(CC_A, UNDERTAKING, 'cc_rec_000001');
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(res.body.id);
    const rows = await env.admin.query(
      `select count(*)::int as n from app.connector_compliance_record where connector_id = $1`,
      [CC_A],
    );
    expect(rows.rows[0].n).toBe(1);
    const audit = await env.admin.query(
      `select after from app.audit_event where entity_id = $1 and action = 'connector.compliance_recorded'`,
      [CC_A],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].after).toMatchObject({ recordId: res.body.id, kind: 'UNDERTAKING' });

    const s = await summary(CC_A);
    expect(s.body.undertaking.id).toBe(res.body.id);
    expect(s.body.activationBlockers).toEqual(['ACTIVE_AGREEMENT']);
    const still = await activate('cc_act_000002');
    expect(still.status).toBe(409);
    expect(still.body.error.details).toEqual([{ field: 'agreement', issue: 'NO_ACTIVE_AGREEMENT' }]);
  });

  it('TEST-CCOMP-03 a future day, a validTo not after issuedOn and an identity number in the evidence are refused, and nothing is written', async () => {
    const future = await record(CC_A, { ...UNDERTAKING, signedOn: dayOffset(3) }, 'cc_rec_000003');
    expect(future.status).toBe(422);
    expect(future.body.error.details?.[0]).toMatchObject({ field: 'signedOn', issue: 'IN_FUTURE' });
    const backwards = await record(
      CC_A,
      {
        kind: 'CERTIFICATION',
        certificationType: 'DSA certification',
        issuer: 'Synthetic Institute',
        certificateNumber: 'CERT-CC-1',
        issuedOn: dayOffset(-10),
        validTo: dayOffset(-10),
        evidenceRef: 'synthetic-cert-cc',
      },
      'cc_rec_000004',
    );
    expect(backwards.status).toBe(422);
    const pan = await record(CC_A, { ...UNDERTAKING, evidenceRef: 'copy of ABCDE1234F' }, 'cc_rec_000005');
    expect(pan.status).toBe(422);
    const rows = await env.admin.query(
      `select count(*)::int as n from app.connector_compliance_record where connector_id = $1`,
      [CC_A],
    );
    expect(rows.rows[0].n).toBe(1);
  });

  it('TEST-CCOMP-04 with an agreement in force, the connector is activated on its VERIFIED check', async () => {
    await env.admin.query(
      `insert into app.connector_agreement (id, tenant_id, connector_id, version, valid_from, valid_to, permitted_products,
                                           share_rule_scope, evidence_ref, status, created_by, updated_by)
       values ('cag_01JZCC00000000000000000001', $1, $2, 1, now() - interval '1 day', now() + interval '365 days',
               array['PL','BL'], 'STANDARD', 'synthetic-agreement-cc', 'ACTIVE', 'iso', 'iso')`,
      [env.A.tenantId, CC_A],
    );
    const s = await summary(CC_A);
    expect(s.body.activeAgreement).toMatchObject({
      id: 'cag_01JZCC00000000000000000001',
      permittedProducts: ['PL', 'BL'],
    });
    expect(s.body.activationBlockers).toEqual([]);
    const res = await activate('cc_act_000003');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('ACTIVE');
    expect(await statusOf(CC_A)).toBe('ACTIVE');
  });

  it('TEST-CCOMP-05 certification and training close their gaps; the newest certification is in force, and an expired one is a gap again', async () => {
    const cert = {
      kind: 'CERTIFICATION',
      certificationType: 'DSA certification',
      issuer: 'Synthetic Institute',
      certificateNumber: 'CERT-CC-2',
      issuedOn: dayOffset(-30),
      validTo: dayOffset(700),
      evidenceRef: 'synthetic-cert-cc-2',
    };
    expect((await record(CC_A, cert, 'cc_rec_000006')).status).toBe(201);
    const training = {
      kind: 'TRAINING',
      courseName: 'Fair practices and code of conduct',
      completedOn: dayOffset(-5),
      evidenceRef: 'synthetic-training-cc',
    };
    expect((await record(CC_A, training, 'cc_rec_000007')).status).toBe(201);
    let s = await summary(CC_A);
    expect(s.body.gaps).toEqual([]);
    expect(s.body.certification).toMatchObject({ certificateNumber: 'CERT-CC-2', validTo: cert.validTo });
    expect(s.body.training).toMatchObject({ courseName: 'Fair practices and code of conduct' });
    expect(s.body.history).toHaveLength(3);

    const expired = {
      ...cert,
      certificateNumber: 'CERT-CC-OLD',
      issuedOn: '2023-01-01',
      validTo: '2024-01-01',
    };
    expect((await record(CC_A, expired, 'cc_rec_000008')).status).toBe(201);
    s = await summary(CC_A);
    expect(s.body.certification.certificateNumber).toBe('CERT-CC-OLD');
    expect(s.body.gaps).toEqual(['CERTIFICATION_EXPIRED']);
    expect(s.body.activationBlockers).toEqual([]);
  });

  it('TEST-CCOMP-06 a terminated connector, a reader without connector.manage and a change to a stored record are all refused', async () => {
    const terminated = await record(CC_T, { ...UNDERTAKING, evidenceRef: 'synthetic-t' }, 'cc_rec_000009');
    expect(terminated.status).toBe(409);
    expect(terminated.body.error.details?.[0]).toMatchObject({ issue: 'CONNECTOR_TERMINATED' });
    const reading = await request(reader())
      .post(`/v1/connectors/${CC_B}/compliance-records`)
      .set('Idempotency-Key', 'cc_rec_000010')
      .send(UNDERTAKING);
    expect(reading.status).toBe(403);
    // A reader that is not the relationship owner does not see the connector at all.
    expect((await request(reader()).get(`/v1/connectors/${CC_B}/compliance`)).status).toBe(404);
    await expect(
      env.admin.query(
        `update app.connector_compliance_record set evidence_ref = 'changed' where connector_id = $1`,
        [CC_A],
      ),
    ).rejects.toThrow();
    await expect(
      env.admin.query(`delete from app.connector_compliance_record where connector_id = $1`, [CC_A]),
    ).rejects.toThrow();
  });

  it('TEST-CCOMP-07 the DSA list gives each connector’s agreement, undertaking, certification and training, without contact or PAN data', async () => {
    const res = await request(manager()).get('/v1/connectors/dsa-list');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const a = res.body.data.find((r: { connectorId: string }) => r.connectorId === CC_A);
    expect(a).toMatchObject({
      legalName: 'Synthetic Compliance Partner 1',
      status: 'ACTIVE',
      permittedProducts: ['PL', 'BL'],
      undertakingVersion: 'DSA-UNDERTAKING-V1',
      undertakingSignedOn: UNDERTAKING.signedOn,
      certificateNumber: 'CERT-CC-OLD',
      certificationValidTo: '2024-01-01',
      gaps: ['CERTIFICATION_EXPIRED'],
    });
    expect(a.trainingCompletedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const b = res.body.data.find((r: { connectorId: string }) => r.connectorId === CC_B);
    expect(b.gaps).toEqual(['UNDERTAKING', 'ACTIVE_AGREEMENT', 'CERTIFICATION', 'TRAINING']);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/XXXXX1234X|\+9198765|@cc\.example\.com/);

    const active = await request(manager()).get('/v1/connectors/dsa-list?status=ACTIVE');
    expect(active.body.data.map((r: { connectorId: string }) => r.connectorId)).toContain(CC_A);
    expect(active.body.data.map((r: { connectorId: string }) => r.connectorId)).not.toContain(CC_B);

    const first = await request(manager()).get('/v1/connectors/dsa-list?limit=1');
    expect(first.body.data).toHaveLength(1);
    expect(first.body.meta).toMatchObject({ limit: 1 });
    expect(first.body.meta.nextCursor).toBe(first.body.data[0].connectorId);
    const next = await request(manager()).get(
      `/v1/connectors/dsa-list?limit=1&cursor=${first.body.meta.nextCursor}`,
    );
    expect(next.body.data[0].connectorId > first.body.data[0].connectorId).toBe(true);

    expect((await request(reader()).get('/v1/connectors/dsa-list')).status).toBe(403);
  });
});
