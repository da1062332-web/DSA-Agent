// apps/api/test/connector-split.int.spec.ts — owner: Bhushan — P2-03 commission split between the DSA and a connector, against a real database.
// Covers what only a database can: the connector share on the routes, the payable written by the production wiring, the database rule
// that one calculation's payables never pass 100%, the connector on an application, and the portal (a partner sees only their own
// lines). Synthetic data only.
import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

const RAO = 'con_sp_rao'; // gets a 60% share
const SITA = 'con_sp_sita'; // no share configured: the standard 70%
const B_CON = 'con_sp_b'; // tenant B's connector
const LENDER = 'lnd_01J00000000000000000000S01'; // the calculate route takes a ULID-shaped lender id
const PLAN = 'cpl_sp_a1';

async function connector(id: string, tenantId: string, branchId: string, ownerId: string, n: number) {
  await q(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Person', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, 'ACTIVE', 'iso', 'iso')`,
    [
      id,
      tenantId,
      `Synthetic ${id}`,
      `+9198765008${String(n).padStart(2, '0')}`,
      h(`m${id}`),
      `${id}@split.example.com`,
      h(`e${id}`),
      Buffer.from('synthetic'),
      h(`p${id}`),
      branchId,
      ownerId,
    ],
  );
}
async function portalUser(userId: string, connectorId: string, tenantId: string, branchId: string) {
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, user_type, primary_branch_id, connector_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'Portal User', 'CONNECTOR', $5, $6, 'iso', 'iso')`,
    [userId, tenantId, `sub-${userId}`, `${userId}@split.example.com`, branchId, connectorId],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const owner = a.userIds[0];
  await connector(RAO, a.tenantId, a.branchId, owner, 10);
  await connector(SITA, a.tenantId, a.branchId, owner, 11);
  await connector(B_CON, env.B.tenantId, env.B.branchId, env.B.userIds[0], 90);
  await portalUser('usr_sp_rao', RAO, a.tenantId, a.branchId);
  await portalUser('usr_sp_sita', SITA, a.tenantId, a.branchId);
  await portalUser('usr_sp_b', B_CON, env.B.tenantId, env.B.branchId);

  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Split Lender', 'NBFC', $3, $3)`,
    [LENDER, a.tenantId, owner],
  );
  await q(
    `insert into app.commission_plan (id, tenant_id, lender_id, status, created_by, updated_by) values ($1, $2, $3, 'ACTIVE', $4, $4)`,
    [PLAN, a.tenantId, LENDER, owner],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const manager = () => env.appAs(env.A, ['connector.manage', 'connector.read', 'commission.calculate']);
const portal = (userId: string, tenantId = env.A.tenantId, branchId = env.A.branchId) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(testPrincipal({ id: userId, tenantId, primaryBranchId: branchId, grants: [] })),
  });

async function patch(id: string, body: Record<string, unknown>) {
  const cur = await q(`select lock_version from app.connector where id = $1`, [id]);
  return request(manager())
    .patch(`/v1/connectors/${id}`)
    .set('If-Match', `"${cur.rows[0].lock_version}"`)
    .send(body);
}

describe('TEST-P203-INT the connector share', () => {
  it('TEST-P203-INT-01 a manager sets a connector’s share; it is returned, audited, and can be cleared', async () => {
    const res = await patch(RAO, { splitShareRate: 0.6 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.splitShareRate).toBe(0.6);
    const audit = await q(
      `select count(*)::int as n from app.audit_event where action = 'connector.split_changed' and entity_id = $1`,
      [RAO],
    );
    expect(audit.rows[0].n).toBe(1);

    const got = await request(manager()).get(`/v1/connectors/${RAO}`);
    expect(got.body.splitShareRate).toBe(0.6);
    // The share can be 100%, but not more, and not negative.
    expect((await patch(RAO, { splitShareRate: 1.2 })).status).toBe(422);
    expect((await patch(RAO, { splitShareRate: -0.1 })).status).toBe(422);
  });

  it('TEST-P203-INT-02 a request that names a parent or an override is not a thing any more: the fields are ignored', async () => {
    const res = await patch(RAO, { splitShareRate: 0.6, parentConnectorId: SITA, parentOverrideRate: 0.1 });
    expect(res.status).toBe(200);
    expect(res.body.parentConnectorId).toBeUndefined();
    const row = await q(`select parent_connector_id, parent_override_rate from app.connector where id = $1`, [
      RAO,
    ]);
    expect(row.rows[0]).toEqual({ parent_connector_id: null, parent_override_rate: null });
  });
});

describe('TEST-P203-INT the payable on a calculation', () => {
  let calcId = '';
  it('TEST-P203-INT-03 a commission of 10,000.00 on a 60% connector pays 6,000.00; the DSA keeps 4,000.00', async () => {
    const res = await request(manager()).post('/v1/commission/calculate').send({
      lenderId: LENDER,
      trancheId: 'trn_sp_1',
      eventDate: '2026-11-30',
      basisAmount: '1000000.00',
      customRate: 0.01,
      connectorId: RAO,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    calcId = res.body.calculation.id;
    expect(res.body.payable).toMatchObject({ connectorId: RAO, amount: '6000.00' });
    const rows = await q(
      `select connector_id, share_rate::text as rate, amount::text as amount from app.commission_payable where calculation_id = $1`,
      [calcId],
    );
    expect(rows.rows).toEqual([{ connector_id: RAO, rate: '0.60000000', amount: '6000.00' }]);
  });

  it('TEST-P203-INT-04 a connector with no configured share is paid the standard 70%', async () => {
    const res = await request(manager()).post('/v1/commission/calculate').send({
      lenderId: LENDER,
      trancheId: 'trn_sp_2',
      eventDate: '2026-11-30',
      basisAmount: '500000.00',
      customRate: 0.02,
      connectorId: SITA,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.payable).toMatchObject({ connectorId: SITA, amount: '7000.00' });
  });

  it('TEST-P203-INT-05 the database refuses a payable that would take a calculation past 100%', async () => {
    const attempt = await q(
      `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
       values ('cpay_sp_over', $1, $2, $3, 0.45, 4500.00, 'ELIGIBLE', 'iso', 'iso')`,
      [env.A.tenantId, calcId, SITA],
    ).then(
      () => 'ok',
      (e) => String(e.message),
    );
    expect(attempt).toMatch(/exceed 100%/);
    // 40% is exactly what is left, and is allowed.
    await q(
      `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
       values ('cpay_sp_rest', $1, $2, $3, 0.4, 4000.00, 'ELIGIBLE', 'iso', 'iso')`,
      [env.A.tenantId, calcId, SITA],
    );
    await q(`delete from app.commission_payable where id = 'cpay_sp_rest'`);
  });
});

describe('TEST-P203-INT the partner portal', () => {
  const lines = async (userId: string, tenantId?: string, branchId?: string) => {
    const res = await request(portal(userId, tenantId, branchId)).get('/portal/v1/statements');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  };

  it('TEST-P203-INT-06 a partner sees only their own line, and nothing that names another partner', async () => {
    const rao = await lines('usr_sp_rao');
    expect(rao.lines.map((l: { amount: { amount: string } }) => l.amount.amount)).toEqual(['6000.00']);
    expect(rao.connectorId).toBe(RAO);
    const sita = await lines('usr_sp_sita');
    expect(sita.lines.map((l: { amount: { amount: string } }) => l.amount.amount)).toEqual(['7000.00']);
    for (const body of [rao, sita]) {
      const text = JSON.stringify(body);
      expect(text).not.toContain('con_sp_other');
    }
    expect(JSON.stringify(rao)).not.toContain(SITA);
    expect(JSON.stringify(sita)).not.toContain(RAO);
  });

  it('TEST-P203-INT-07 a partner of another tenant sees nothing', async () => {
    const b = await lines('usr_sp_b', env.B.tenantId, env.B.branchId);
    expect(b.lines).toEqual([]);
  });

  it('TEST-P203-INT-08 a partner cannot raise a dispute on another partner’s line', async () => {
    const sitaLine = (await q(`select id from app.commission_payable where connector_id = $1`, [SITA]))
      .rows[0].id;
    const dispute = await request(portal('usr_sp_rao'))
      .post('/portal/v1/disputes')
      .set('Idempotency-Key', 'sp_dispute_000001')
      .send({
        subjectType: 'STATEMENT_LINE',
        subjectId: sitaLine,
        category: 'COMMISSION_CALCULATION',
        reason: 'Not mine to dispute',
      });
    expect(dispute.status).toBe(404);
  });
});

describe('TEST-P203-INT the partner behind an application', () => {
  it('TEST-P203-INT-09 the application summary names the connector of its lead, so a verified disbursement pays that partner', async () => {
    const a = env.A;
    const u = a.userIds[0];
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ('cust_sp_1', $1, 'INDIVIDUAL', 'Synthetic Person', $2, $3, $3)`,
      [a.tenantId, a.branchId, u],
    );
    await q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                             connector_id, created_by, updated_by)
       values ('lead_sp_1', $1, $2, 'Synthetic Lead', '+919876500777', decode('000000000000000000000000000000cc', 'hex'), 'PL',
               'REFERRAL', $3, $4, $3, $3)`,
      [a.tenantId, a.branchId, u, RAO],
    );
    await q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, requested_amount, applicant_type,
                                         sales_owner_id, created_by, updated_by)
       values ('app_sp_1', $1, $2, 'cust_sp_1', 'lead_sp_1', 'PL', 300000, 'SALARIED', $3, $3, $3)`,
      [a.tenantId, a.branchId, u],
    );
    await q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                         sales_owner_id, created_by, updated_by)
       values ('app_sp_2', $1, $2, 'cust_sp_1', 'PL', 100000, 'SALARIED', $3, $3, $3)`,
      [a.tenantId, a.branchId, u],
    );
    const deps = createProductionDeps(createTxRunner(env.db));
    const ctx = {
      principal: testPrincipal({ id: u, tenantId: a.tenantId, primaryBranchId: a.branchId, grants: [] }),
      correlationId: 'corr-sp-summary',
      now: new Date('2026-11-30T10:00:00Z'),
    };
    const summary = (id: string) =>
      createTxRunner(env.db).withTenantTx(ctx, (tx) =>
        deps.applicationPort!.getApplicationSummary(tx, ctx, id),
      );
    expect((await summary('app_sp_1'))?.connectorId).toBe(RAO);
    expect((await summary('app_sp_2'))?.connectorId).toBeNull();
  });
});
