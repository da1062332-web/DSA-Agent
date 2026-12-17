// A partner tax value saved from the Partner tax tab must be the value the payout check reads (F-01), against a real database with the
// production wiring. Synthetic data only.
//
// The tenant-level row of a setting is spelled two ways: scope_id = the tenant's id (what migration 0148 seeds) and scope_id = '-' (what
// PUT /v1/settings/TENANT/<key> writes for a key with no row). The payout check read only the first, so an owner who entered the four
// values on the tab still met "Partner tax settings are not complete"; and a save over a seeded value sent the seed's version, was
// refused as stale or added a second row.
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
const PARTNER = 'con_pts_one';
const PAYABLE = `cpay_${ulid()}`;
const KEYS = [
  'finance.tdsRateBps',
  'finance.tdsThresholdRupees',
  'finance.tdsNoPanRateBps',
  'finance.partnerGstRateBps',
] as const;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

const CODES: PermissionCode[] = [
  'settings.manage',
  'payout.request',
  'payout.view',
  'connector.read',
  'connector.manage',
  'finance.view',
];

const appAs = (tenant: 'A' | 'B') => {
  const t = env[tenant];
  return createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: t.userIds[0],
        tenantId: t.tenantId,
        primaryBranchId: t.branchId,
        authTime: new Date().toISOString(),
        grants: CODES.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      }),
    ),
  });
};

const rowsFor = async (tenantId: string, key: string) =>
  (
    await env.admin.query(
      `select scope_id, value, lock_version from app.setting where tenant_id = $1 and scope_type = 'TENANT' and key = $2`,
      [tenantId, key],
    )
  ).rows as { scope_id: string; value: number; lock_version: number }[];

const put = (tenant: 'A' | 'B', key: string, value: number, version: number) =>
  request(appAs(tenant))
    .put(`/v1/settings/TENANT/${key}`)
    .set('If-Match', `"${version}"`)
    .send({ value, locked: false });

beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Partner', 'Synthetic Person', '+919876500901', $3, 'pts@tax.example.com', $4, $5, $6,
             'ABCDE****F', $7, $8, 'ACTIVE', 'iso', 'iso')`,
    [
      PARTNER,
      env.A.tenantId,
      h('m-pts'),
      h('e-pts'),
      Buffer.from('synthetic'),
      h('p-pts'),
      env.A.branchId,
      env.A.userIds[0],
    ],
  );
  await seedApprovedBankAccount(env.admin, env.A.tenantId, PARTNER);
  await env.admin.query(`set session_replication_role = replica`, []);
  await env.admin.query(
    `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
     values ($1, $2, $3, $4, 0.7, '2500.00', 'ELIGIBLE', 'iso', 'iso')`,
    [PAYABLE, env.A.tenantId, `ccal_${PAYABLE}`, PARTNER],
  );
  await env.admin.query(`set session_replication_role = origin`, []);
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('partner tax settings saved through the settings API reach the payout check (TEST-PTS-INT)', () => {
  it('TEST-PTS-INT-101 four values saved on a tenant with none unblock the payout request that was refused', async () => {
    await env.admin.query(`delete from app.setting where tenant_id = $1 and key = any($2::text[])`, [
      env.A.tenantId,
      [...KEYS],
    ]);
    const body = { connectorId: PARTNER, payableIds: [PAYABLE] };
    const refused = await request(appAs('A'))
      .post('/v1/payout-requests')
      .set('Idempotency-Key', 'pts_payout_before_001')
      .send(body);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details[0].issue).toBe('PARTNER_TAX_SETTINGS_MISSING');

    for (const [key, value] of [
      [KEYS[0], 200],
      [KEYS[1], 20000],
      [KEYS[2], 2000],
      [KEYS[3], 1800],
    ] as const) {
      const res = await put('A', key, value, 0);
      expect(res.status, `${key} ${JSON.stringify(res.body)}`).toBe(200);
    }
    // The settings API spells the tenant row's scope_id '-': the very row the payout check used to miss.
    expect((await rowsFor(env.A.tenantId, KEYS[0]))[0]).toMatchObject({ scope_id: '-', value: 200 });

    const ok = await request(appAs('A'))
      .post('/v1/payout-requests')
      .set('Idempotency-Key', 'pts_payout_after_0001')
      .send(body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    // Gross 2,500 is below the 20,000 threshold, so no TDS: the tax line is there and the payout total is the gross.
    expect(ok.body).toMatchObject({ grossTotal: '2500.00', tdsTotal: '0.00' });
  });

  it('TEST-PTS-INT-102 a value that migration 0148 seeded is shown with its own version and changed in place, never as a second row', async () => {
    const before = await rowsFor(env.B.tenantId, KEYS[0]);
    expect(before).toHaveLength(1);
    expect(before[0]!.scope_id).toBe(env.B.tenantId);

    const listed = await request(appAs('B')).get('/v1/settings/effective');
    expect(listed.status).toBe(200);
    const row = (listed.body.data as { key: string; value: unknown; tenantVersion: number }[]).find(
      (s) => s.key === KEYS[0],
    )!;
    expect(row).toMatchObject({ value: 200, tenantVersion: before[0]!.lock_version });

    // The version the screen was given is accepted; version 0 (a key that looks unset) is not.
    const stale = await put('B', KEYS[0], 300, 0);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const saved = await put('B', KEYS[0], 300, row.tenantVersion);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    const after = await rowsFor(env.B.tenantId, KEYS[0]);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      scope_id: env.B.tenantId,
      value: 300,
      lock_version: before[0]!.lock_version + 1,
    });
  });

  it('TEST-PTS-INT-103 a tenant never reads or changes the other tenant’s values', async () => {
    const a = await rowsFor(env.A.tenantId, KEYS[0]);
    const b = await rowsFor(env.B.tenantId, KEYS[0]);
    expect(a.map((r) => r.value)).toEqual([200]);
    expect(b.map((r) => r.value)).toEqual([300]);
  });
});
