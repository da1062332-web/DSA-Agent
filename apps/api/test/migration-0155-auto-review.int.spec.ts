// TEST-APP-M155: rehearsal for migration 0155 (automatic credit review). The database is built from the migrations before 0155; then the
// verify script FAILs, 0155 is applied (and re-applied: it is idempotent), the verify script passes, the database refuses bad rows, and
// the rollback script refuses while a run exists and restores the pre-0155 state once none does. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M155 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000155_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';

const exec = async (text: string) => {
  const result = await env.admin.query(text);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(BATCH, '155.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL');

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0155-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000155')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-APP-M155 migration 0155 rehearsal', () => {
  it('TEST-APP-M155-01 before the apply every verify row FAILs', async () => {
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length);
  });

  it('TEST-APP-M155-02 applying 0155 leaves every verify row PASS, and a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M155)));
    expect(failures(await verify())).toEqual([]);
    await exec(sql(path.join(MIGRATIONS, M155)));
    expect(failures(await verify())).toEqual([]);
    const flag = await exec(
      `select value from app.feature_flag where key = 'application.auto_credit_review'`,
    );
    expect(flag.rows).toEqual([{ value: false }]);
  });

  it('TEST-APP-M155-03 the database refuses a second open run on a file and a finished run without a finish time', async () => {
    const a = env.A;
    const u = a.userIds[0];
    await exec(`insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
                values ('cust_m155', '${a.tenantId}', 'INDIVIDUAL', 'Synthetic Person', '${a.branchId}', '${u}', '${u}')`);
    await exec(`insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount,
                  applicant_type, sales_owner_id, created_by, updated_by)
                values ('app_m155', '${a.tenantId}', '${a.branchId}', 'cust_m155', 'PL', 500000.00, 'SALARIED', '${u}', '${u}', '${u}')`);
    const run = (id: string, status: string, finished = 'null') =>
      exec(`insert into app.application_auto_review (id, tenant_id, application_id, status, requested_by, finished_at)
            values ('${id}', '${a.tenantId}', 'app_m155', '${status}', '${u}', ${finished})`);
    await run('arv_m155a', 'QUEUED');
    await expect(run('arv_m155b', 'RUNNING')).rejects.toThrow(/application_auto_review_one_open/);
    await expect(run('arv_m155c', 'APPROVED')).rejects.toThrow(/application_auto_review_finished_check/);
    await run('arv_m155d', 'HELD', 'now()');
  });

  it('TEST-APP-M155-04 the rollback refuses while a run exists, and restores the pre-0155 state once none does', async () => {
    await expect(exec(sql(path.join(BATCH, '155.rollback.sql')))).rejects.toThrow(/Rollback 0155 refused/);
    await exec(`rollback`).catch(() => undefined);
    await exec(`delete from app.application_auto_review`);
    await exec(sql(path.join(BATCH, '155.rollback.sql')));
    const left = await exec(`select to_regclass('app.application_auto_review')::text as t`);
    expect(left.rows[0]!.t).toBeNull();
    expect(failures(await verify()).length).toBeGreaterThan(0);
  });
});
