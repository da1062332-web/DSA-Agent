// F-01 tax on partner payouts against a real database (migration 0148), with the production wiring. Synthetic data only.
// The payable fixtures are inserted with FK triggers off (superuser seed), as in connector-portal.int.spec.ts, so the commission
// chain behind them does not have to be built.
//
// Workflow (task section 5): partner Rao has Rs 18,000 paid this year → a Rs 6,000 line crosses the Rs 20,000 threshold and
// shows TDS at the configured rate → another user approves → the payment is recorded and the net is what is paid → the
// quarter's register totals the TDS of the paid lines → a clawback reverses the tax line.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { ulid } from 'ulid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { financialPeriod, indiaDate } from '../src/modules/finance/partner-tax';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { seedApprovedBankAccount } from './support/bank-account-fixture';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const RAO = 'con_tax_rao';
const NOPAN = 'con_tax_nopan';
const OTHER_TENANT_PARTNER = 'con_tax_b';
// Payable ids are checked as cpay_<ULID> by the payout routes.
const P_RAO = `cpay_${ulid()}`;
const P_NOPAN = `cpay_${ulid()}`;
const P_B = `cpay_${ulid()}`;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

const FINANCE: PermissionCode[] = [
  'payout.request',
  'payout.view',
  'payout.approve',
  'payout.record_payment',
  'adjustment.create',
  'adjustment.approve',
  'invoice.view',
  'export.run',
  'connector.read',
  'connector.manage',
  'finance.view',
  'commission.view',
];

async function seedConnector(id: string, tenant: IsolationEnv['A'], n: number) {
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Person', $4, $5, $6, $7, $8, $9, 'ABCDE****F', $10, $11, 'ACTIVE', 'iso', 'iso')`,
    [
      id,
      tenant.tenantId,
      `Synthetic ${id}`,
      `+9198765007${String(n).padStart(2, '0')}`,
      h(`m${id}`),
      `${id}@tax.example.com`,
      h(`e${id}`),
      Buffer.from('synthetic'),
      h(`p${id}`),
      tenant.branchId,
      tenant.userIds[0],
    ],
  );
  // A payout is requested only for a partner with an approved bank account (AUD-P1-02).
  await seedApprovedBankAccount(env.admin, tenant.tenantId, id);
}

async function seedPayable(id: string, tenantId: string, connectorId: string, amount: string) {
  await env.admin.query(`set session_replication_role = replica`, []);
  await env.admin.query(
    `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
     values ($1, $2, $3, $4, 0.7, $5, 'ELIGIBLE', 'iso', 'iso')`,
    [id, tenantId, `ccal_${id}`, connectorId, amount],
  );
  await env.admin.query(`set session_replication_role = origin`, []);
}

/** An earlier, already-paid line of this financial year, so the yearly total starts at `gross`. */
async function seedPaidHistory(tenantId: string, connectorId: string, gross: string) {
  const fy = financialPeriod(indiaDate(new Date())).financialYear;
  await env.admin.query(`set session_replication_role = replica`, []);
  await env.admin.query(
    `insert into app.payout_tax_line (id, tenant_id, payable_id, payout_id, payout_line_id, connector_id, gross, tds_rate_bps,
       tds_basis, tds_amount, net, financial_year, quarter, status, paid_on, created_by, updated_by)
     values ($1, $2, 'cpay_hist', 'prq_hist', $3, $4, $5, 0, 'BELOW_THRESHOLD', 0, $5, $6, 1, 'PAID', current_date, 'iso', 'iso')`,
    [`ptl_hist_${connectorId}`, tenantId, `pln_hist_${connectorId}`, connectorId, gross, fy],
  );
  await env.admin.query(`set session_replication_role = origin`, []);
}

const appAs = (userIndex: 0 | 1, tenant: 'A' | 'B' = 'A') => {
  const t = env[tenant];
  return createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: t.userIds[userIndex],
        tenantId: t.tenantId,
        primaryBranchId: t.branchId,
        authTime: new Date().toISOString(),
        grants: FINANCE.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      }),
    ),
  });
};

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedConnector(RAO, env.A, 11);
  await seedConnector(NOPAN, env.A, 12);
  await seedConnector(OTHER_TENANT_PARTNER, env.B, 21);
  await seedPaidHistory(env.A.tenantId, RAO, '18000.00');
  await seedPaidHistory(env.A.tenantId, NOPAN, '25000.00');
  await seedPayable(P_RAO, env.A.tenantId, RAO, '6000.00');
  await seedPayable(P_NOPAN, env.A.tenantId, NOPAN, '1000.00');
  await seedPayable(P_B, env.B.tenantId, OTHER_TENANT_PARTNER, '6000.00');
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('F-01 partner payout tax (TEST-F01-INT)', () => {
  let raoPayout = '';

  it('TEST-F01-INT-01 migration 0148 verify passes on the migrated database', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const verify = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../tools/sql/0148/verify.sql'),
      'utf8',
    );
    const res = (await env.admin.query(verify)) as unknown as
      | { rows: { check_name: string; result: string }[] }[]
      | {
          rows: { check_name: string; result: string }[];
        };
    const rows = Array.isArray(res) ? res[res.length - 1]!.rows : res.rows;
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.filter((r) => r.result !== 'PASS')).toEqual([]);
  });

  it('TEST-F01-INT-02 the tax profile reads defaults, saves with If-Match, and is audited', async () => {
    const first = await request(appAs(0)).get(`/v1/connectors/${RAO}/tax-profile`);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({
      gstRegistered: false,
      panOperative: true,
      ldcRateBps: null,
      lockVersion: 0,
    });

    const bad = await request(appAs(0))
      .put(`/v1/connectors/${RAO}/tax-profile`)
      .set('If-Match', '"0"')
      .send({ gstRegistered: false, ldcRateBps: 50 });
    expect(bad.status).toBe(422);

    const put = await request(appAs(0))
      .put(`/v1/connectors/${NOPAN}/tax-profile`)
      .set('If-Match', '"0"')
      .send({ gstRegistered: false, panOperative: false });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.panOperative).toBe(false);
    const stale = await request(appAs(0))
      .put(`/v1/connectors/${NOPAN}/tax-profile`)
      .set('If-Match', '"0"')
      .send({ gstRegistered: true });
    expect(stale.status).toBe(409);
    const audit = await env.admin.query(
      `select count(*)::int as n from app.audit_event where action = 'connector.tax_profile_changed' and entity_id = $1`,
      [NOPAN],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('TEST-F01-INT-03 Rao’s Rs 6,000 line crosses the threshold: TDS at the configured rate, the payout total is the net', async () => {
    const res = await request(appAs(0))
      .post('/v1/payout-requests')
      .set('Idempotency-Key', 'f01_payout_rao_0001')
      .send({ connectorId: RAO, payableIds: [P_RAO] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    raoPayout = res.body.id;
    expect(res.body.total).toBe('5880.00');
    expect(res.body).toMatchObject({ grossTotal: '6000.00', tdsTotal: '120.00', gstTotal: '0.00' });
    expect(res.body.lines[0].tax).toMatchObject({
      tdsBasis: 'STANDARD',
      tdsRateBps: 200,
      tdsAmount: '120.00',
      net: '5880.00',
    });

    const read = await request(appAs(1)).get(`/v1/payout-requests/${raoPayout}`);
    expect(read.status).toBe(200);
    expect(read.body.lines[0].tax.status).toBe('PENDING');
  });

  it('TEST-F01-INT-04 an inoperative PAN takes the no-PAN rate', async () => {
    const res = await request(appAs(0))
      .post('/v1/payout-requests')
      .set('Idempotency-Key', 'f01_payout_np_00001')
      .send({ connectorId: NOPAN, payableIds: [P_NOPAN] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.lines[0].tax).toMatchObject({
      tdsBasis: 'NO_PAN',
      tdsRateBps: 2000,
      tdsAmount: '200.00',
    });
    expect(res.body.total).toBe('800.00');
    // Cancelling voids the tax; the payable is free to join another payout, which works it out again.
    const cancel = await request(appAs(0))
      .post(`/v1/payout-requests/${res.body.id}/cancel`)
      .send({ reason: 'Synthetic cancel' });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const st = await env.admin.query(`select status from app.payout_tax_line where payout_id = $1`, [
      res.body.id,
    ]);
    expect(st.rows.map((r) => r.status)).toEqual(['VOID']);
  });

  it('TEST-F01-INT-05 approved by another user, paid: the register total equals the TDS on the paid lines', async () => {
    const approve = await request(appAs(1))
      .post(`/v1/payout-requests/${raoPayout}/approval`)
      .set('Idempotency-Key', 'f01_approve_rao_001')
      .send({ decision: 'APPROVED' });
    expect(approve.status, JSON.stringify(approve.body)).toBeLessThan(300);
    const paid = await request(appAs(1))
      .post(`/v1/payout-requests/${raoPayout}/payment`)
      .set('Idempotency-Key', 'f01_payment_rao_001')
      .send({ paymentRef: 'SYNTH-REF-0001' });
    expect(paid.status, JSON.stringify(paid.body)).toBeLessThan(300);
    expect(paid.body.total).toBe('5880.00');

    const today = indiaDate(new Date());
    const { financialYear, quarter } = financialPeriod(today);
    const label = `${financialYear.slice(0, 4)}-Q${quarter}`;
    const reg = await request(appAs(0)).get(`/v1/finance/tds-register?quarter=${label}`);
    expect(reg.status, reg.text).toBe(200);
    expect(reg.headers['content-type']).toContain('text/csv');
    const rows = reg.text.trim().split('\r\n');
    const raoRow = rows.find((r) => r.includes(P_RAO))!;
    expect(raoRow).toContain('ABCDE****F');
    expect(raoRow).toContain(today);
    expect(raoRow).toContain(',120.00,');
    const dbTotal = await env.admin.query(
      `select coalesce(sum(tds_amount), 0)::text as t from app.payout_tax_line
        where tenant_id = $1 and financial_year = $2 and quarter = $3 and status = 'PAID'`,
      [env.A.tenantId, financialYear, quarter],
    );
    const totalRow = rows[rows.length - 1]!.split(',');
    expect(totalRow[0]).toBe('TOTAL (paid lines)');
    expect(Number(totalRow[8])).toBe(Number(dbTotal.rows[0].t));
    const audit = await env.admin.query(
      `select count(*)::int as n from app.audit_event where action = 'tds_register.exported'`,
      [],
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);

    const badQuarter = await request(appAs(0)).get('/v1/finance/tds-register?quarter=2026-Q5');
    expect(badQuarter.status).toBe(422);
  });

  it('TEST-F01-INT-06 a clawed-back payable reverses its tax line', async () => {
    const claw = await request(appAs(0))
      .post('/v1/clawbacks')
      .set('Idempotency-Key', 'f01_clawback_rao_01')
      .send({ payableId: P_RAO, amount: '6000.00', reason: 'Synthetic loan cancelled' });
    expect(claw.status, JSON.stringify(claw.body)).toBeLessThan(300);
    const ok = await request(appAs(1))
      .post(`/v1/clawbacks/${claw.body.id}/approval`)
      .set('Idempotency-Key', 'f01_claw_approve_01')
      .send({});
    expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300);
    const line = await env.admin.query(
      `select status, reversed_at is not null as reversed from app.payout_tax_line where payable_id = $1`,
      [P_RAO],
    );
    expect(line.rows).toEqual([{ status: 'REVERSED', reversed: true }]);
  });

  it('TEST-F01-INT-07 partner and tenant isolation: tenant B sees neither tenant A’s profile nor its register lines', async () => {
    const profile = await request(appAs(0, 'B')).get(`/v1/connectors/${RAO}/tax-profile`);
    expect(profile.status).toBe(404);
    const put = await request(appAs(0, 'B'))
      .put(`/v1/connectors/${RAO}/tax-profile`)
      .set('If-Match', '"0"')
      .send({ gstRegistered: true });
    expect(put.status).toBe(404);
    const { financialYear, quarter } = financialPeriod(indiaDate(new Date()));
    const reg = await request(appAs(0, 'B')).get(
      `/v1/finance/tds-register?quarter=${financialYear.slice(0, 4)}-Q${quarter}`,
    );
    expect(reg.status).toBe(200);
    expect(reg.text).not.toContain(P_RAO);
    expect(reg.text).not.toContain(RAO);
  });

  it('TEST-F01-INT-08 the register needs export.run as well as invoice view', async () => {
    const noExport = createApp({
      deps: createProductionDeps(createTxRunner(env.db)),
      corsAllowedOrigins: [],
      auth: fakeAuth(
        testPrincipal({
          id: env.A.userIds[0],
          tenantId: env.A.tenantId,
          primaryBranchId: env.A.branchId,
          grants: [{ code: 'invoice.view', scope: 'TENANT', branchIds: [] }],
        }),
      ),
    });
    expect((await request(noExport).get('/v1/finance/tds-register?quarter=2026-Q3')).status).toBe(403);
  });

  it('TEST-F01-INT-09 a missing setting refuses the payout rather than guessing a rate', async () => {
    await env.admin.query(`delete from app.setting where tenant_id = $1 and key = 'finance.tdsRateBps'`, [
      env.B.tenantId,
    ]);
    const res = await request(appAs(0, 'B'))
      .post('/v1/payout-requests')
      .set('Idempotency-Key', 'f01_payout_b_000001')
      .send({ connectorId: OTHER_TENANT_PARTNER, payableIds: [P_B] });
    expect(res.status).toBe(409);
    expect(res.body.error.details[0].issue).toBe('PARTNER_TAX_SETTINGS_MISSING');
    const lines = await env.admin.query(
      `select count(*)::int as n from app.payout_line where payable_id = $1`,
      [P_B],
    );
    expect(lines.rows[0].n).toBe(0);
  });
});
