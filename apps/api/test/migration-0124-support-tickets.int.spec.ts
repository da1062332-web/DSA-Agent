// P4-12 TEST-M124: rehearsal for migration 0124 (support desk) on a throwaway Postgres (Testcontainers). Owner: Dipanshu.
// Applies every migration before 0124, checks the verify script fails, applies 0124, checks it passes, re-applies (idempotent),
// proves the constraints and row-level security, then runs the rollback script and applies again. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M124 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000124_'))!;
const read = (p: string) => readFileSync(p, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';
let A = '';
let B = '';

const exec = async (text: string) => {
  const result = await env.admin.query(text);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(read(path.join(BATCH, '124.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check);
const apply = () => exec(read(path.join(MIGRATIONS, M124)));
const count = async (sql: string) => Number((await exec(`SELECT count(*)::int AS n FROM ${sql}`)).rows[0]!.n);
const grants = () => count(`app.role_permission WHERE permission_code LIKE 'support_ticket.%'`);
const permissions = () => count(`app.permission WHERE code LIKE 'support_ticket.%'`);
const ticket = (tenant: string, id: string, extra = `'OPEN', NULL`) => `
  INSERT INTO app.support_ticket (id, tenant_id, reference_type, issue_type, priority, status, root_cause, title, description,
                                  reporter_id, due_at, created_by, updated_by)
  VALUES ('${id}', '${tenant}', 'GENERAL', 'BUG', 'P1', ${extra}, 'Synthetic ticket', 'A synthetic problem report.',
          'usr_m124', now(), 'usr_m124', 'usr_m124')`;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0124-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000124')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  A = env.A.tenantId;
  B = env.B.tenantId;
  // A customer tenant with the two roles the verify script looks at, as it exists before the apply.
  await exec(
    `INSERT INTO app.role (id, tenant_id, code, name, created_by)
     SELECT 'role_m124_' || lower(v.code), '${A}', v.code, v.code, 'iso'
       FROM (VALUES ('ROLE-ORG-OWNER'), ('ROLE-RM')) AS v(code)
      WHERE NOT EXISTS (SELECT 1 FROM app.role r WHERE r.tenant_id = '${A}' AND r.code = v.code)`,
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('P4-12 TEST-M124 migration 0124 support tickets', () => {
  it('TEST-M124-01 the verify script fails before the apply', async () => {
    expect(failures(await verify())).toContain('support_ticket and support_sla_setting exist');
    expect(await permissions()).toBe(0);
  });

  it('TEST-M124-02 applies, its verify passes, and applying again changes nothing', async () => {
    await apply();
    expect(failures(await verify())).toEqual([]);
    const before = await grants();
    await apply();
    expect(failures(await verify())).toEqual([]);
    expect(await grants()).toBe(before);
    expect(await permissions()).toBe(2);
  });

  it('TEST-M124-03 a resolved ticket needs its root cause, and the API role sees only its own tenant and never deletes', async () => {
    await exec(ticket(A, 'stk_m124_a'));
    await exec(ticket(B, 'stk_m124_b'));
    await expect(exec(ticket(A, 'stk_m124_nocause', `'RESOLVED', NULL`))).rejects.toThrow(/check/i);
    const api = new pg.Client({ connectionString: env.apiDatabaseUrl });
    await api.connect();
    try {
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [A]);
      expect((await api.query(`SELECT id FROM app.support_ticket`)).rows.map((r) => r.id)).toEqual([
        'stk_m124_a',
      ]);
      await expect(api.query(`DELETE FROM app.support_ticket`)).rejects.toThrow(/permission denied/);
      await api.query('ROLLBACK');
    } finally {
      await api.end();
    }
  });

  it('TEST-M124-04 the rollback removes the tables, the permissions and every grant of them, and nothing else', async () => {
    const otherGrants = () => count(`app.role_permission WHERE permission_code NOT LIKE 'support_ticket.%'`);
    const roles = () => count('app.role');
    const keptGrants = await otherGrants();
    const keptRoles = await roles();
    expect(await grants()).toBeGreaterThan(0);

    await exec(read(path.join(BATCH, '124.rollback.sql')));

    expect(failures(await verify())).toEqual(
      expect.arrayContaining([
        'support_ticket and support_sla_setting exist',
        'the two support_ticket permissions exist',
      ]),
    );
    expect(
      (
        await exec(
          `SELECT to_regclass('app.support_ticket') AS t, to_regclass('app.support_sla_setting') AS s`,
        )
      ).rows,
    ).toEqual([{ t: null, s: null }]);
    expect(await grants()).toBe(0);
    expect(await permissions()).toBe(0);
    expect(await otherGrants()).toBe(keptGrants);
    expect(await roles()).toBe(keptRoles);
  });

  it('TEST-M124-05 the migration applies again after the rollback', async () => {
    await apply();
    expect(failures(await verify())).toEqual([]);
    expect(await count('app.support_ticket')).toBe(0);
  });
});
