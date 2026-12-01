// TEST-LEAD-M116: rehearsal for migration 0116 (telecaller routing by language and pincode, task P3-01). The database is built from
// the migrations before 0116; then the verify script FAILs, 0116 is applied (and re-applied: it is idempotent), the verify script
// passes, the database refuses bad values and accepts INTERESTED, and the rollback script refuses while data depends on 0116 and
// restores the pre-0116 state once none does. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M116 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000116_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';

const exec = async (text: string) => {
  const result = await env.admin.query(text);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(BATCH, '116.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL');

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0116-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000116')) {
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

const queue = (id: string, languages: string, prefixes: string) => `
  insert into app.work_queue (id, tenant_id, code, name, kind, record_types, languages, pincode_prefixes, created_by, updated_by)
  values ('${id}', '${env.A.tenantId}', '${id.toUpperCase().replace(/_/g, '-')}', 'Telecallers', 'FUNCTIONAL', '{LEAD}',
          '${languages}', '${prefixes}', 'iso', 'iso')`;
const activity = (id: string, outcome: string) => `
  insert into app.activity (id, tenant_id, subject_type, subject_id, kind, outcome_code, occurred_at, actor_id, actor_branch_id)
  values ('${id}', '${env.A.tenantId}', 'LEAD', 'lead_m116', 'CALL', '${outcome}', now(), 'iso', '${env.A.branchId}')`;

describe('TEST-LEAD-M116 migration 0116 rehearsal', () => {
  it('TEST-LEAD-M116-01 before the apply every verify row FAILs except the unchanged CALL-needs-outcome row', async () => {
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length - 1);
    await expect(exec(activity('act_m116_pre', 'INTERESTED'))).rejects.toThrow();
  });

  it('TEST-LEAD-M116-02 applying 0116 leaves every verify row PASS, and a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M116)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);
    await exec(sql(path.join(MIGRATIONS, M116)));
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-LEAD-M116-03 the database accepts INTERESTED and the language set-up, and refuses bad codes and prefixes', async () => {
    await exec(activity('act_m116_ok', 'INTERESTED'));
    await exec(activity('act_m116_cb', 'CALLBACK_REQUESTED'));
    await expect(exec(activity('act_m116_bad', 'MAYBE'))).rejects.toThrow();
    await exec(queue('wq_m116_ok', '{MR,HI}', '{411,4110}'));
    await expect(exec(queue('wq_m116_lang', '{XX}', '{}'))).rejects.toThrow();
    await expect(exec(queue('wq_m116_zero', '{MR}', '{0411}'))).rejects.toThrow();
    await expect(exec(queue('wq_m116_long', '{MR}', '{4110450}'))).rejects.toThrow();
    await expect(exec(queue('wq_m116_nolang', '{}', '{411}'))).rejects.toThrow();
    // A queue with neither languages nor prefixes is an ordinary queue, exactly as before 0116.
    await exec(queue('wq_m116_plain', '{}', '{}'));
    await exec(`insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                                      owner_user_id, preferred_language, created_by, updated_by)
                values ('lead_m116', '${env.A.tenantId}', '${env.A.branchId}', 'Synthetic Lead', '+919876500999',
                        decode('00', 'hex'), 'PL', 'WEBSITE', '${env.A.userIds[0]}', 'MR', 'iso', 'iso')`);
    await expect(
      exec(`update app.lead set preferred_language = 'XX' where id = 'lead_m116'`),
    ).rejects.toThrow();
  });

  it('TEST-LEAD-M116-04 rollback refuses while data depends on 0116, and restores the pre-0116 state once none does', async () => {
    await expect(exec(sql(path.join(BATCH, '116.rollback.sql')))).rejects.toThrow(/Rollback 0116 refused/);
    await exec('rollback').catch(() => undefined);
    await exec(`update app.lead set preferred_language = null where id = 'lead_m116'`);
    await exec(
      `update app.work_queue set languages = '{}', pincode_prefixes = '{}' where tenant_id = '${env.A.tenantId}'`,
    );
    await exec(`update app.activity set outcome_code = 'CONNECTED' where outcome_code = 'INTERESTED'`);
    await exec(sql(path.join(BATCH, '116.rollback.sql')));
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length - 1);
    await expect(exec(activity('act_m116_after', 'INTERESTED'))).rejects.toThrow();
  });
});
