// Re-test 2 of the manual test report (2026-12-03): the access cases the testers could not run on hosted because no sales account was
// available (RBAC-02, RBAC-03, RBAC-05, all "Not Run: needs sign-in as the sales user"). Here the sales user is real: a ROLE-SALES-EXEC
// role with the seed's grants (seeds/demo/platform.ts, the set a provisioned tenant gets), assigned at OWN scope as in the seed, and the
// principal is resolved from the database by the production resolver. Real Postgres with every migration (the isolation harness).
// Synthetic data only.
import type { PermissionCode, Principal } from '@dsa/contracts';
import { createPrincipalResolver } from '@dsa/kernel';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLES } from '../../../seeds/demo/platform';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { fakeAuth } from './support/fake-auth';

let env: IsolationEnv;
let sales: Principal;
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
const idem = () => `idem_mtr2_${Date.now()}_${Math.random().toString(36).slice(2)}`;

const SALES_USER = 'usr_mtr2_sales';
const SALES_ROLE = 'role_mtr2_sales';
const OTHER_BRANCH = 'br_mtr2_pun';
const LEAD_OWN = 'lead_mtr2_own';
const LEAD_OTHER_BRANCH = 'lead_mtr2_pun';
const SALES_GRANTS = ROLES.find((r) => r.code === 'ROLE-SALES-EXEC')!.permissions;

/** The permissions behind the administration screens and the newly guarded catalogue and commission actions. */
const ADMIN_ONLY = [
  'config.manage',
  'settings.manage',
  'user.manage',
  'role.read',
  'role.manage',
  'org.manage',
  'team.manage',
  'lender.manage',
  'product.manage',
  'commission.calculate',
];

async function seedLead(id: string, branchId: string, owner: string, n: number) {
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                           preferred_language, created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Lead', $4, decode($5, 'hex'), 'PL', 'WEBSITE', $6, 'MR', 'mtr2', 'mtr2')`,
    [id, env.A.tenantId, branchId, `+9198765022${String(n).padStart(2, '0')}`, `1${n}`, owner],
  );
}

const asSales = () => createApp({ deps: env.deps, corsAllowedOrigins: [], auth: fakeAuth(sales) });

beforeAll(async () => {
  env = await startIsolationEnv();
  const A = env.A;
  await q(
    `insert into app.branch (id, tenant_id, organisation_id, code, name, created_by, updated_by)
     values ($1, $2, $3, 'PUN01', 'Pune', 'mtr2', 'mtr2')`,
    [OTHER_BRANCH, A.tenantId, A.orgId],
  );
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, status, created_by, updated_by)
     values ($1, $2, 'sub-mtr2-sales', 'sales1@iso-a.example.com', 'Sameer Sales', $3, 'ACTIVE', 'mtr2', 'mtr2')`,
    [SALES_USER, A.tenantId, A.branchId],
  );
  await q(
    `insert into app.role (id, tenant_id, code, name, is_template, created_by)
     values ($1, $2, 'ROLE-SALES-EXEC', 'Sales executive', true, 'mtr2')`,
    [SALES_ROLE, A.tenantId],
  );
  const granted = await q(
    `insert into app.role_permission (tenant_id, role_id, permission_code)
     select $1, $2, p.code from app.permission p where p.code = any($3::text[])`,
    [A.tenantId, SALES_ROLE, SALES_GRANTS],
  );
  // Every permission the seed lists exists in the catalogue, so the role holds exactly the seed's set.
  expect(granted.rowCount).toBe(SALES_GRANTS.length);
  await q(
    `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, created_by)
     values ('ura_mtr2_sales', $1, $2, $3, 'OWN', '{}', 'mtr2')`,
    [A.tenantId, SALES_USER, SALES_ROLE],
  );
  await seedLead(LEAD_OWN, A.branchId, SALES_USER, 1);
  await seedLead(LEAD_OTHER_BRANCH, OTHER_BRANCH, A.userIds[0], 2);

  sales = await createPrincipalResolver(createTxRunner(env.db)).resolve(
    {
      subject: 'sub-mtr2-sales',
      tenantId: A.tenantId,
      aal: 'aal1',
      mfaVerifiedAt: null,
      email: 'sales1@iso-a.example.com',
      authMethods: ['password'],
    },
    { correlationId: 'corr_mtr2', now: new Date() },
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('re-test 2 2026-12-03: the sales user (RBAC-02, RBAC-03, RBAC-05)', () => {
  it('TEST-MTR2-RBAC-00 the sales principal read from the database holds the seed grants at OWN scope and no administration permission', () => {
    const codes = sales.grants.map((g) => g.code as string);
    expect(new Set(codes)).toEqual(new Set(SALES_GRANTS));
    expect(sales.grants.every((g) => g.scope === 'OWN')).toBe(true);
    for (const code of ADMIN_ONLY) expect(codes, code).not.toContain(code);
  });

  it('TEST-MTR2-RBAC-02 the administration APIs behind /config and /roles answer 403 to the sales user, and nothing is changed', async () => {
    const app = asSales();
    expect((await request(app).get('/v1/config')).status).toBe(403);
    expect((await request(app).get('/v1/roles')).status).toBe(403);
    const patch = await request(app).patch('/v1/config').send({ routingMode: 'ROUND_ROBIN' });
    expect(patch.status).toBe(403);
    const stored = await q(
      `select count(*)::int as n from app.setting where tenant_id = $1 and key like 'ops.%'`,
      [env.A.tenantId],
    );
    expect(stored.rows[0].n).toBe(0);
  });

  it('TEST-MTR2-RBAC-03 a lead in another branch is not found (404) for the sales user, who still opens their own; an admin sees it exists', async () => {
    const app = asSales();
    const other = await request(app).get(`/v1/leads/${LEAD_OTHER_BRANCH}`);
    expect(other.status).toBe(404);
    expect(JSON.stringify(other.body)).not.toContain('Synthetic Lead');
    expect((await request(app).get(`/v1/leads/${LEAD_OWN}`)).status).toBe(200);
    expect(
      (await request(env.appAs(env.A, ['lead.read' as PermissionCode])).get(`/v1/leads/${LEAD_OTHER_BRANCH}`))
        .status,
    ).toBe(200);
  });

  it('TEST-MTR2-RBAC-05 adding a lender or a product and calculating commission are refused (403) to the sales user and to a user with no permission', async () => {
    for (const app of [asSales(), env.appAs(env.A, [])]) {
      const lender = await request(app)
        .post('/v1/lenders')
        .set('Idempotency-Key', idem())
        .send({ name: 'Synthetic Bank', lenderType: 'BANK' });
      expect(lender.status).toBe(403);
      const product = await request(app)
        .post('/v1/products')
        .set('Idempotency-Key', idem())
        .send({
          lenderId: 'lnd_mtr2_none',
          name: 'Synthetic PL',
          category: 'PL',
          applicantTypes: ['SALARIED'],
          secured: false,
        });
      expect(product.status).toBe(403);
      const commission = await request(app)
        .post('/v1/commission/calculate')
        .send({ lenderId: 'lnd_01M8XXXXXXXXXXXXXXXXXXXXXX', trancheId: 'tr_mtr2', basisAmount: '100000.00' });
      expect(commission.status).toBe(403);
    }
    expect(await q(`select 1 from app.lender where tenant_id = $1`, [env.A.tenantId])).toHaveProperty(
      'rowCount',
      0,
    );
  });

  it('TEST-MTR2-RBAC-05b the new designated permissions and the old config.manage fallback are both let through', async () => {
    for (const codes of [['lender.manage', 'product.manage'], ['config.manage']] as PermissionCode[][]) {
      const app = env.appAs(env.A, codes);
      const lender = await request(app)
        .post('/v1/lenders')
        .set('Idempotency-Key', idem())
        .send({ name: `Synthetic Bank ${codes[0]}`, lenderType: 'BANK' });
      expect(lender.status, JSON.stringify(lender.body)).toBe(201);
      const product = await request(app)
        .post('/v1/products')
        .set('Idempotency-Key', idem())
        .send({
          lenderId: lender.body.id,
          name: 'Synthetic PL',
          category: 'PL',
          applicantTypes: ['SALARIED'],
          secured: false,
        });
      expect(product.status, JSON.stringify(product.body)).toBe(201);
    }
    // commission.calculate passes the permission check; with no commission plan the answer is a business refusal, not 403.
    const calc = await request(env.appAs(env.A, ['commission.calculate' as PermissionCode]))
      .post('/v1/commission/calculate')
      .send({ lenderId: 'lnd_01M8XXXXXXXXXXXXXXXXXXXXXX', trancheId: 'tr_mtr2', basisAmount: '100000.00' });
    expect(calc.status, JSON.stringify(calc.body)).not.toBe(403);
  });
});
