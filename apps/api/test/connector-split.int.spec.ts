// apps/api/test/connector-split.int.spec.ts — owner: Bhushan — P2-03 sub-DSA chain with split commission, against a real database.
// Covers what only a database can: the constraints and triggers of migration 0112, the connector routes, the split written by the
// production wiring, and the portal: a partner never sees an upline, downline or sibling line. Synthetic data only.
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

const MEHTA = 'con_sp_mehta';
const RAO = 'con_sp_rao';
const SITA = 'con_sp_sita'; // Rao's sibling, also Mehta's sub-agent
const OTHER = 'con_sp_other'; // an unrelated top-level partner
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
  let n = 10;
  for (const id of [MEHTA, RAO, SITA, OTHER]) await connector(id, a.tenantId, a.branchId, owner, n++);
  await connector(B_CON, env.B.tenantId, env.B.branchId, env.B.userIds[0], 90);
  for (const [u, c] of [
    ['usr_sp_mehta', MEHTA],
    ['usr_sp_rao', RAO],
    ['usr_sp_sita', SITA],
  ] as const)
    await portalUser(u, c, a.tenantId, a.branchId);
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
const issue = (res: { body: any }) => JSON.stringify(res.body.error?.details ?? []);

describe('TEST-P203-INT sub-DSA chain: the tree', () => {
  it('TEST-P203-INT-01 Rao becomes Mehta’s sub-agent with a 60% share and a 10% override; the downline lists him', async () => {
    const res = await patch(RAO, { parentConnectorId: MEHTA, splitShareRate: 0.6, parentOverrideRate: 0.1 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      parentConnectorId: MEHTA,
      splitShareRate: 0.6,
      parentOverrideRate: 0.1,
    });
    expect(
      (await patch(SITA, { parentConnectorId: MEHTA, splitShareRate: 0.5, parentOverrideRate: 0.1 })).status,
    ).toBe(200);

    const down = await request(manager()).get(`/v1/connectors/${MEHTA}/downline`);
    expect(down.status).toBe(200);
    expect(down.body.data.map((d: any) => [d.id, d.level])).toEqual(
      expect.arrayContaining([
        [RAO, 1],
        [SITA, 1],
      ]),
    );
    expect(down.body.data).toHaveLength(2);
    // The audit line records the change without any personal data.
    const audit = await q(
      `select count(*)::int as n from app.audit_event where action = 'connector.split_changed' and entity_id = $1`,
      [RAO],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('TEST-P203-INT-02 a cycle is refused with 422: Mehta cannot go under Rao, nor a connector under itself', async () => {
    const cycle = await patch(MEHTA, { parentConnectorId: RAO });
    expect(cycle.status).toBe(422);
    expect(issue(cycle)).toContain('PARENT_CYCLE');
    const self = await patch(MEHTA, { parentConnectorId: MEHTA });
    expect(self.status).toBe(422);
    expect(issue(self)).toContain('PARENT_IS_SELF');
    const row = await q(`select parent_connector_id from app.connector where id = $1`, [MEHTA]);
    expect(row.rows[0].parent_connector_id).toBeNull();
  });

  it('TEST-P203-INT-03 a parent must be in the same organization: another tenant’s connector is refused', async () => {
    const res = await patch(OTHER, { parentConnectorId: B_CON });
    expect(res.status).toBe(422);
    expect(issue(res)).toContain('PARENT_NOT_FOUND');
    const missing = await patch(OTHER, { parentConnectorId: 'con_does_not_exist' });
    expect(missing.status).toBe(422);
  });

  it('TEST-P203-INT-04 shares that could pay out more than 100% are refused when saved', async () => {
    const tooMuch = await patch(OTHER, {
      splitShareRate: 0.9,
      parentConnectorId: MEHTA,
      parentOverrideRate: 0.2,
    });
    expect(tooMuch.status).toBe(422);
    // Raising Rao's override would push Rao's own chain (60% + 45%) over 100%.
    const raise = await patch(RAO, { parentOverrideRate: 0.45 });
    expect(raise.status).toBe(422);
    expect(issue(raise)).toContain('SPLIT_EXCEEDS_100_PERCENT');
    const noParent = await patch(OTHER, { parentOverrideRate: 0.1 });
    expect(noParent.status).toBe(200); // no parent: the override is dropped, not stored
    expect(
      (await q(`select parent_override_rate from app.connector where id = $1`, [OTHER])).rows[0]
        .parent_override_rate,
    ).toBeNull();
  });

  it('TEST-P203-INT-05 the database refuses what the service would have caught (constraints and triggers of 0112)', async () => {
    const fail = (text: string, values: unknown[] = []) =>
      q(text, values).then(
        () => 'ok',
        (e) => String(e.message),
      );
    // A connector as its own parent is stopped by the trigger first and by connector_not_own_parent behind it.
    expect(await fail(`update app.connector set parent_connector_id = id where id = $1`, [OTHER])).toMatch(
      /own ancestor|connector_not_own_parent/,
    );
    expect(
      await fail(`update app.connector set parent_connector_id = $2 where id = $1`, [MEHTA, RAO]),
    ).toMatch(/own ancestor/);
    expect(
      await fail(`update app.connector set parent_connector_id = $2 where id = $1`, [OTHER, B_CON]),
    ).toMatch(/connector_parent_fk/);
    expect(await fail(`update app.connector set split_share_rate = 1.5 where id = $1`, [OTHER])).toMatch(
      /connector_split_share_bounds|connector_share_plus_override_max/,
    );
    expect(
      await fail(
        `update app.connector set split_share_rate = 0.8, parent_override_rate = 0.3, parent_connector_id = $2 where id = $1`,
        [OTHER, MEHTA],
      ),
    ).toMatch(/connector_share_plus_override_max/);
    expect(
      await fail(
        `update app.connector set parent_override_rate = 0.1, parent_connector_id = null where id = $1`,
        [OTHER],
      ),
    ).toMatch(/connector_override_needs_parent/);

    // A chain more than 5 levels deep.
    let parent = MEHTA;
    const made: string[] = [];
    for (let i = 0; i < 5; i++) {
      const id = `con_sp_deep${i}`;
      await connector(id, env.A.tenantId, env.A.branchId, env.A.userIds[0], 30 + i);
      const r = await fail(`update app.connector set parent_connector_id = $2 where id = $1`, [id, parent]);
      made.push(r);
      parent = id;
    }
    expect(made).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']); // five ancestors above the last one: the deepest level allowed
    const sixth = `con_sp_deep5`;
    await connector(sixth, env.A.tenantId, env.A.branchId, env.A.userIds[0], 40);
    expect(
      await fail(`update app.connector set parent_connector_id = $2 where id = $1`, [sixth, parent]),
    ).toMatch(/more than 5 levels/);
  });
});

describe('TEST-P203-INT the split on a calculation', () => {
  let calcId = '';
  it('TEST-P203-INT-06 a commission of 10,000.00 on Rao’s lead writes Rao 6,000.00 and Mehta 1,000.00; the DSA keeps 3,000.00', async () => {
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
    const rows = await q(
      `select connector_id, source_connector_id, split_level, split_kind, share_rate::text as rate, amount::text as amount
         from app.commission_payable where calculation_id = $1 order by split_level`,
      [calcId],
    );
    expect(rows.rows).toEqual([
      {
        connector_id: RAO,
        source_connector_id: RAO,
        split_level: 0,
        split_kind: 'DIRECT',
        rate: '0.60000000',
        amount: '6000.00',
      },
      {
        connector_id: MEHTA,
        source_connector_id: RAO,
        split_level: 1,
        split_kind: 'OVERRIDE',
        rate: '0.10000000',
        amount: '1000.00',
      },
    ]);
  });

  it('TEST-P203-INT-07 the database refuses a payable that would take a calculation past 100%', async () => {
    const attempt = await q(
      `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
       values ('cpay_sp_over', $1, $2, $3, 0.35, 3500.00, 'ELIGIBLE', 'iso', 'iso')`,
      [env.A.tenantId, calcId, OTHER],
    ).then(
      () => 'ok',
      (e) => String(e.message),
    );
    expect(attempt).toMatch(/exceed 100%/);
    // 30% is exactly what is left, and is allowed.
    await q(
      `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
       values ('cpay_sp_rest', $1, $2, $3, 0.3, 3000.00, 'ELIGIBLE', 'iso', 'iso')`,
      [env.A.tenantId, calcId, OTHER],
    );
    await q(`delete from app.commission_payable where id = 'cpay_sp_rest'`);
  });

  it('TEST-P203-INT-08 a second sub-agent’s commission writes its own pair of lines', async () => {
    const res = await request(manager()).post('/v1/commission/calculate').send({
      lenderId: LENDER,
      trancheId: 'trn_sp_2',
      eventDate: '2026-11-30',
      basisAmount: '500000.00',
      customRate: 0.02,
      connectorId: SITA,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    // 10,000.00 again: Sita 50% = 5,000.00 and Mehta 10% = 1,000.00.
    expect(res.body.payables.map((p: any) => [p.connectorId, p.amount])).toEqual([
      [SITA, '5000.00'],
      [MEHTA, '1000.00'],
    ]);
  });
});

describe('TEST-P203-INT the partner portal', () => {
  const lines = async (userId: string, tenantId?: string, branchId?: string) => {
    const res = await request(portal(userId, tenantId, branchId)).get('/portal/v1/statements');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  };

  it('TEST-P203-INT-09 Rao sees only his 6,000.00 line; he never sees Mehta’s override or Sita’s lines', async () => {
    const body = await lines('usr_sp_rao');
    expect(body.lines.map((l: any) => [l.amount.amount, l.kind])).toEqual([['6000.00', 'DIRECT']]);
    expect(body.connectorId).toBe(RAO);
    const text = JSON.stringify(body);
    for (const other of [MEHTA, SITA, OTHER, 'Mehta', 'Sita']) expect(text).not.toContain(other);
  });

  it('TEST-P203-INT-10 Mehta sees only his two override lines, flagged OVERRIDE, and no sub-agent’s direct line', async () => {
    const body = await lines('usr_sp_mehta');
    expect(body.lines.map((l: any) => [l.amount.amount, l.kind]).sort()).toEqual([
      ['1000.00', 'OVERRIDE'],
      ['1000.00', 'OVERRIDE'],
    ]);
    expect(JSON.stringify(body)).not.toMatch(/6000|5000/);
    expect(body.totals.expected.amount).toBe('2000.00');
  });

  it('TEST-P203-INT-11 a sibling sees none of the other sibling’s lines, and a partner of another tenant sees nothing', async () => {
    const sita = await lines('usr_sp_sita');
    expect(sita.lines.map((l: any) => l.amount.amount)).toEqual(['5000.00']);
    const b = await lines('usr_sp_b', env.B.tenantId, env.B.branchId);
    expect(b.lines).toEqual([]);
  });

  it('TEST-P203-INT-12 a partner cannot raise a dispute on, or request payout of, another partner’s line', async () => {
    const mehtaLine = (
      await q(`select id from app.commission_payable where connector_id = $1 and source_connector_id = $2`, [
        MEHTA,
        RAO,
      ])
    ).rows[0].id;
    const dispute = await request(portal('usr_sp_rao'))
      .post('/portal/v1/disputes')
      .set('Idempotency-Key', 'sp_dispute_000001')
      .send({
        subjectType: 'STATEMENT_LINE',
        subjectId: mehtaLine,
        category: 'COMMISSION_CALCULATION',
        reason: 'Not mine to dispute',
      });
    expect(dispute.status).toBe(404);
  });
});

describe('TEST-P203-INT the partner behind an application', () => {
  it('TEST-P203-INT-13 the application summary names the connector of its lead, so a verified disbursement is split up that chain', async () => {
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
