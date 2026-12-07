// AUD-P1-02 (owner decision 2026-12-08) against a real database, with the production wiring: a payout is requested, and approved, only for a
// partner with an approved bank account, through both the staff route and the partner portal. TEST-PBA-INT. Synthetic data only.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { ulid } from 'ulid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { seedApprovedBankAccount } from './support/bank-account-fixture';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const NONE = 'con_pba_none'; // no bank account at all
const PENDING = 'con_pba_pending'; // an account not yet approved
const OK = 'con_pba_ok'; // an approved account
const PORTAL_NONE = 'usr_pba_portal_none';
const PORTAL_OK = 'usr_pba_portal_ok';
const P = {
  none: `cpay_${ulid()}`,
  pending: `cpay_${ulid()}`,
  ok1: `cpay_${ulid()}`,
  ok2: `cpay_${ulid()}`,
  portal_none: `cpay_${ulid()}`,
  portal_ok: `cpay_${ulid()}`,
};
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

const STAFF: PermissionCode[] = [
  'payout.request',
  'payout.view',
  'payout.approve',
  'connector.read',
  'finance.view',
];
const staff = (userIndex: 0 | 1) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: env.A.userIds[userIndex],
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: STAFF.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
      }),
    ),
  });
const portal = (id: string) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: [],
      }),
    ),
  });

const count = async (connectorId: string) =>
  (
    await env.admin.query(`select count(*)::int as n from app.payout_request where connector_id = $1`, [
      connectorId,
    ])
  ).rows[0].n as number;
const stateOf = async (payableId: string) =>
  (await env.admin.query(`select state from app.commission_payable where id = $1`, [payableId])).rows[0]
    .state as string;

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const connector = (id: string, n: number) =>
    env.admin.query(
      `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                  encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                  created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Person', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, 'ACTIVE', 'iso', 'iso')`,
      [
        id,
        a.tenantId,
        `Synthetic Payout Partner ${n}`,
        `+91987650800${n}`,
        h(`m-${id}`),
        `${id}@pba.example.com`,
        h(`e-${id}`),
        Buffer.from('synthetic'),
        h(`p-${id}`),
        a.branchId,
        a.userIds[0],
      ],
    );
  await connector(NONE, 1);
  await connector(PENDING, 2);
  await connector(OK, 3);
  await seedApprovedBankAccount(env.admin, a.tenantId, PENDING, 'PENDING_APPROVAL');
  await seedApprovedBankAccount(env.admin, a.tenantId, OK);
  for (const [user, connectorId, n] of [
    [PORTAL_NONE, NONE, 1],
    [PORTAL_OK, OK, 2],
  ] as const) {
    await env.admin.query(
      `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, user_type, primary_branch_id, connector_id,
                                 created_by, updated_by)
       values ($1, $2, $3, $4, 'Portal User', 'CONNECTOR', $5, $6, 'iso', 'iso')`,
      [user, a.tenantId, `sub-pba-${n}`, `portal${n}@pba.example.com`, a.branchId, connectorId],
    );
  }
  await env.admin.query(`set session_replication_role = replica`, []);
  const payable = (key: keyof typeof P, connectorId: string) =>
    env.admin.query(
      `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
       values ($1, $2, $3, $4, 0.7, 3000.00, 'ELIGIBLE', 'iso', 'iso')`,
      [P[key], a.tenantId, `ccal_${P[key]}`, connectorId],
    );
  await payable('none', NONE);
  await payable('pending', PENDING);
  await payable('ok1', OK);
  await payable('ok2', OK);
  await payable('portal_none', NONE);
  await payable('portal_ok', OK);
  await env.admin.query(`set session_replication_role = origin`, []);
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

const requestPayout = (connectorId: string, payableId: string, key: string) =>
  request(staff(0))
    .post('/v1/payout-requests')
    .set('Idempotency-Key', key)
    .send({ connectorId, payableIds: [payableId] });

describe('payout bank account check (TEST-PBA-INT)', () => {
  it('TEST-PBA-INT-01 staff: a partner with no account, or one not yet approved, gets no payout request; the payable stays free', async () => {
    for (const [connectorId, key, tag] of [
      [NONE, 'none', 'none'],
      [PENDING, 'pending', 'pending'],
    ] as const) {
      const res = await requestPayout(connectorId, P[key], `pba_staff_${tag}_0001`);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
      expect(res.body.error.details?.[0]).toMatchObject({
        field: 'connectorId',
        issue: 'PAYEE_BANK_ACCOUNT_REQUIRED',
      });
      expect(await count(connectorId)).toBe(0);
      expect(await stateOf(P[key])).toBe('ELIGIBLE');
    }
  });

  it('TEST-PBA-INT-02 staff: an approved account lets the request through; disabling it later stops the approval, not a rejection', async () => {
    const created = await requestPayout(OK, P.ok1, 'pba_staff_ok_0001');
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const second = await requestPayout(OK, P.ok2, 'pba_staff_ok_0002');
    expect(second.status, JSON.stringify(second.body)).toBe(201);

    await env.admin.query(
      `update app.connector_bank_account set status = 'DISABLED' where connector_id = $1`,
      [OK],
    );

    const approve = await request(staff(1))
      .post(`/v1/payout-requests/${created.body.id}/approval`)
      .set('Idempotency-Key', 'pba_approve_0001')
      .send({ decision: 'APPROVED' });
    expect(approve.status, JSON.stringify(approve.body)).toBe(409);
    expect(approve.body.error.details?.[0]).toMatchObject({ issue: 'PAYEE_BANK_ACCOUNT_REQUIRED' });
    const status = await env.admin.query(`select status from app.payout_request where id = $1`, [
      created.body.id,
    ]);
    expect(status.rows[0].status).toBe('SUBMITTED');
    expect(await stateOf(P.ok1)).toBe('IN_PAYOUT');

    const reject = await request(staff(1))
      .post(`/v1/payout-requests/${second.body.id}/approval`)
      .set('Idempotency-Key', 'pba_reject_0001')
      .send({ decision: 'REJECTED', comment: 'Account disabled' });
    expect(reject.status, JSON.stringify(reject.body)).toBeLessThan(300);
    expect(await stateOf(P.ok2)).toBe('ELIGIBLE');

    // The account is approved again: the same request can now be approved.
    await env.admin.query(`update app.connector_bank_account set status = 'ACTIVE' where connector_id = $1`, [
      OK,
    ]);
    const again = await request(staff(1))
      .post(`/v1/payout-requests/${created.body.id}/approval`)
      .set('Idempotency-Key', 'pba_approve_0002')
      .send({ decision: 'APPROVED' });
    expect(again.status, JSON.stringify(again.body)).toBeLessThan(300);
  });

  it('TEST-PBA-INT-03 partner portal: with no approved account the request is refused with words for the partner; with one it is created', async () => {
    const none = await request(portal(PORTAL_NONE))
      .post('/portal/v1/payout-requests')
      .set('Idempotency-Key', 'pba_portal_none_01')
      .send({ payableIds: [P.portal_none] });
    expect(none.status, JSON.stringify(none.body)).toBe(409);
    expect(none.body.error.details?.[0]).toMatchObject({ issue: 'PAYEE_BANK_ACCOUNT_REQUIRED' });
    expect(none.body.error.message).toMatch(/relationship manager/);
    expect(JSON.stringify(none.body)).not.toMatch(NONE);
    expect(await count(NONE)).toBe(0);
    expect(await stateOf(P.portal_none)).toBe('ELIGIBLE');

    const ok = await request(portal(PORTAL_OK))
      .post('/portal/v1/payout-requests')
      .set('Idempotency-Key', 'pba_portal_ok_0001')
      .send({ payableIds: [P.portal_ok] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.status).toBe('SUBMITTED');
  });
});
