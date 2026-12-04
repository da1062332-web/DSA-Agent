// TEST-SEC-001 cases for the lender statement mapping (owner: Devyani, task P2-02, migration 0146). The mapping says
// which column of a lender's remittance file holds the money, so a crossed row makes one tenant's statements be read
// by another tenant's rules — the wrong column of money, silently, with no parse error to notice. Checked here rather
// than in a unit test: the tenant predicate against a real database with RLS, and the composite foreign key that makes
// a mapping pointing at another tenant's lender impossible to write at all.
// The behaviour itself is in apps/api/test/statement-mapping.spec.ts.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CODES: PermissionCode[] = [...ALL_ADMIN, 'finance.reconcile'];

/** Tenant A reads DD-MM-YYYY, tenant B YYYY-MM-DD, so a crossed mapping is visible rather than merely counted. */
const FORMAT = { a: 'DD-MM-YYYY', b: 'YYYY-MM-DD' } as const;

async function seedLender(t: IsolationEnv['A'], s: 'a' | 'b') {
  const u = t.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);

  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ($1, $2, 'Mapping Lender', 'NBFC', $3, $3)`,
    [`lnd_lsm_${s}`, t.tenantId, u],
  );
  await q(
    `insert into app.lender_statement_mapping (id, tenant_id, lender_id, column_map, date_format,
                                               negative_notation, created_by, updated_by)
     values ($1, $2, $3, $4::jsonb, $5, 'MINUS', $6, $6)`,
    [
      `lsm_${s}1`,
      t.tenantId,
      `lnd_lsm_${s}`,
      JSON.stringify({
        'Loan A/c': 'loanAccount',
        Borrower: 'customerName',
        'Disbursed Amt': 'disbursedAmount',
        Payout: 'commissionAmount',
        'Paid On': 'paidOn',
      }),
      FORMAT[s],
      u,
    ],
  );
}

/** A complete, valid body: every required target named exactly once. The three enums have defaults. */
const validBody = (over: Record<string, unknown> = {}) => ({
  columnMap: {
    'Account Number': 'loanAccount',
    'Customer Name': 'customerName',
    Disbursal: 'disbursedAmount',
    Brokerage: 'commissionAmount',
    'Value Date': 'paidOn',
  },
  ...over,
});

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedLender(env.A, 'a');
  await seedLender(env.B, 'b');
});
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 lender statement mapping: tenants never cross', () => {
  it('API-REC-020: each tenant reads only its own lender mapping', async () => {
    const a = await request(env.appAs(env.A, CODES)).get('/v1/lenders/lnd_lsm_a/statement-mapping');
    expect(a.status).toBe(200);
    expect(a.body.id).toBe('lsm_a1');
    expect(a.body.dateFormat).toBe('DD-MM-YYYY');

    const b = await request(env.appAs(env.B, CODES)).get('/v1/lenders/lnd_lsm_b/statement-mapping');
    expect(b.status).toBe(200);
    expect(b.body.id).toBe('lsm_b1');
    expect(b.body.dateFormat).toBe('YYYY-MM-DD');
  });

  it("API-REC-020: naming another tenant's lender is 404, never that tenant's mapping", async () => {
    const res = await request(env.appAs(env.B, CODES)).get('/v1/lenders/lnd_lsm_a/statement-mapping');
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('Loan A/c');
  });

  it("API-REC-021: tenant B cannot overwrite tenant A's mapping, even with a matching If-Match", async () => {
    const res = await request(env.appAs(env.B, CODES))
      .put('/v1/lenders/lnd_lsm_a/statement-mapping')
      .set('If-Match', '"0"')
      .send(validBody({ dateFormat: 'DD-MMM-YYYY' }));
    expect(res.status).toBe(404);

    const untouched = await env.admin.query(
      `select date_format, version, lock_version from app.lender_statement_mapping where id = 'lsm_a1'`,
      [],
    );
    expect(untouched.rows[0]).toMatchObject({ date_format: 'DD-MM-YYYY', version: 1, lock_version: 0 });
  });

  it('API-REC-021: a save by tenant B lands under tenant B, with no field to aim elsewhere', async () => {
    const res = await request(env.appAs(env.B, CODES))
      .put('/v1/lenders/lnd_lsm_b/statement-mapping')
      .set('If-Match', '"0"')
      .send(validBody({ negativeNotation: 'BRACKETS' }));
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(2);

    // The tenant comes only from the token, so this proves the update landed where the token says.
    const crossed = await env.admin.query(
      `select negative_notation from app.lender_statement_mapping where tenant_id = $1`,
      [env.A.tenantId],
    );
    expect(crossed.rows[0].negative_notation).toBe('MINUS');
  });

  it("a mapping can never point at another tenant's lender: the composite key makes it unwritable", async () => {
    // The structural guarantee behind every test above. Without (tenant_id, lender_id) referencing
    // lender (tenant_id, id), a tenant could attach a mapping to a lender it does not own and read that
    // lender's statements through its own rules.
    await expect(
      env.admin.query(
        `insert into app.lender_statement_mapping (id, tenant_id, lender_id, column_map, created_by, updated_by)
         values ($1, $2, 'lnd_lsm_a', '{}'::jsonb, $3, $3)`,
        ['lsm_crossed', env.B.tenantId, env.B.userIds[0]],
      ),
    ).rejects.toThrow(/lender_statement_mapping/);
  });

  it('one lender has at most one mapping, which is why a save updates rather than inserts', async () => {
    await expect(
      env.admin.query(
        `insert into app.lender_statement_mapping (id, tenant_id, lender_id, column_map, created_by, updated_by)
         values ($1, $2, 'lnd_lsm_a', '{}'::jsonb, $3, $3)`,
        ['lsm_second', env.A.tenantId, env.A.userIds[0]],
      ),
    ).rejects.toThrow(/lender_statement_mapping/);
  });

  it('dsa_app can never delete a mapping: a statement already read by it must stay explainable', async () => {
    const res = await env.admin.query(
      `select count(*)::int as n
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
         cross join lateral aclexplode(c.relacl) a
         join pg_roles r on r.oid = a.grantee
        where n.nspname = 'app' and c.relname = 'lender_statement_mapping'
          and r.rolname = 'dsa_app' and a.privilege_type = 'DELETE'`,
      [],
    );
    expect(res.rows[0].n).toBe(0);
  });
});
