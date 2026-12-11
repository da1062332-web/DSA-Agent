// M-187: My incentives needs incentive.own. Every role of a customer tenant keeps it except the DSA owner, and the platform realm gets none.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

describe('migration 0187 incentive.own (Testcontainers)', () => {
  let env: IsolationEnv;
  beforeAll(async () => {
    env = await startIsolationEnv();
  }, 300_000);
  afterAll(async () => {
    await env?.stop();
  });

  it('TEST-M187-INT-01 the permission exists; roles other than the owner hold it; the owner and the platform realm do not', async () => {
    const perm = await env.admin.query(`select code from app.permission where code = 'incentive.own'`);
    expect(perm.rows).toHaveLength(1);
    const owner = await env.admin.query(
      `select count(*)::int as n from app.role_permission rp join app.role r on r.id = rp.role_id
        where rp.permission_code = 'incentive.own' and r.code = 'ROLE-ORG-OWNER'`,
    );
    expect(owner.rows[0].n).toBe(0);
    const platform = await env.admin.query(
      `select count(*)::int as n from app.role_permission rp join app.tenant t on t.id = rp.tenant_id
        where rp.permission_code = 'incentive.own' and t.tenant_type = 'PLATFORM'`,
    );
    expect(platform.rows[0].n).toBe(0);
    const everyoneElse = await env.admin.query(
      `select count(*)::int as missing from app.role r join app.tenant t on t.id = r.tenant_id
        where t.tenant_type <> 'PLATFORM' and r.code not in ('ROLE-ORG-OWNER', 'ROLE-COMPLIANCE', 'ROLE-POLICY-MGR')
          and not exists (select 1 from app.role_permission rp where rp.role_id = r.id and rp.permission_code = 'incentive.own')`,
    );
    expect(everyoneElse.rows[0].missing).toBe(0);
  });

  it("TEST-ACL-CAT-01 a customer tenant's permission catalogue lists no platform.* code, while the database still holds them", async () => {
    const held = await env.admin.query(
      `select count(*)::int as n from app.permission where code like 'platform.%'`,
    );
    expect(held.rows[0].n).toBeGreaterThan(0);
    const res = await request(env.appAs(env.A, ['role.read'])).get('/v1/permissions');
    expect(res.status).toBe(200);
    const codes: string[] = res.body.data.map((p: { code: string }) => p.code);
    expect(codes.length).toBeGreaterThan(50);
    expect(codes.filter((c) => c.startsWith('platform.'))).toEqual([]);
    expect(codes).toContain('incentive.own');
  });

  it('TEST-M191-INT-01 no Compliance officer or Lender policy manager role holds incentive.own (M-191)', async () => {
    const held = await env.admin.query(
      `select count(*)::int as n from app.role_permission rp join app.role r on r.id = rp.role_id
        where rp.permission_code = 'incentive.own' and r.code in ('ROLE-COMPLIANCE', 'ROLE-POLICY-MGR')`,
    );
    expect(held.rows[0].n).toBe(0);
  });
});
