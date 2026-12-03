// TEST-RSN-M113: rehearsal for migration 0113 (enquiry stage and reason masters, task P4-01). The database is built from the
// migrations before 0113 (the two isolation tenants already exist); then the verify script FAILs, 0113 is applied (and re-applied:
// it is idempotent, and seeds each tenant's 24 defaults once), the verify script passes, the database refuses what it must, and the
// rollback script refuses while data depends on 0113 and restores the pre-0113 state once none does. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M113 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000113_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';

const exec = async (text: string, values?: unknown[]) => {
  const result = await env.admin.query(text, values);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(BATCH, '113.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL');
const count = async (text: string, values: unknown[] = []) => Number((await exec(text, values)).rows[0]!.n);
const reasonOf = async (tenantId: string, type: string, code: string) =>
  String(
    (
      await exec(`select id from app.reason_master where tenant_id = $1 and reason_type = $2 and code = $3`, [
        tenantId,
        type,
        code,
      ])
    ).rows[0]!.id,
  );

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0113-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000113')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  await exec(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ('lead_m113', $1, $2, 'Synthetic Lead', '+919876500113', decode('0113', 'hex'), 'PL', 'WEBSITE', $3, 'iso', 'iso')`,
    [env.A.tenantId, env.A.branchId, env.A.userIds[0]],
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-RSN-M113 migration 0113 rehearsal', () => {
  it('TEST-RSN-M113-01 before the apply every verify row FAILs', async () => {
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length);
  });

  it('TEST-RSN-M113-02 applying 0113 passes every verify row and seeds 24 defaults per tenant; a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M113)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);
    for (const t of [env.A.tenantId, env.B.tenantId]) {
      expect(await count(`select count(*) as n from app.reason_master where tenant_id = $1`, [t])).toBe(24);
    }
    await exec(sql(path.join(MIGRATIONS, M113)));
    expect(failures(await verify())).toEqual([]);
    expect(
      await count(`select count(*) as n from app.reason_master where tenant_id = $1`, [env.A.tenantId]),
    ).toBe(24);
    // The existing lead is untouched: no outcome, no reason.
    expect(
      (await exec(`select enquiry_outcome, reason_id from app.lead where id = 'lead_m113'`)).rows[0],
    ).toEqual({
      enquiry_outcome: null,
      reason_id: null,
    });
  });

  it('TEST-RSN-M113-03 the database refuses a reasonless Not interested, a foreign reason and a timeless follow-up', async () => {
    const rateA = await reasonOf(env.A.tenantId, 'NOT_INTERESTED', 'RATE_TOO_HIGH');
    const rateB = await reasonOf(env.B.tenantId, 'NOT_INTERESTED', 'RATE_TOO_HIGH');
    await expect(
      exec(`update app.lead set enquiry_outcome = 'NOT_INTERESTED' where id = 'lead_m113'`),
    ).rejects.toThrow();
    await expect(
      exec(`update app.lead set enquiry_outcome = 'MAYBE' where id = 'lead_m113'`),
    ).rejects.toThrow();
    await expect(
      exec(`update app.lead set enquiry_outcome = 'NOT_INTERESTED', reason_id = $1 where id = 'lead_m113'`, [
        rateB,
      ]),
    ).rejects.toThrow();
    await exec(
      `update app.lead set enquiry_outcome = 'NOT_INTERESTED', reason_id = $1 where id = 'lead_m113'`,
      [rateA],
    );
    await expect(
      exec(
        `insert into app.reason_master (id, tenant_id, reason_type, code, label, created_by, updated_by)
         values ('rsn_01JDVPXXXXXXXXXXXXXXXXXXXX', $1, 'NOT_INTERESTED', 'RATE_TOO_HIGH', 'Again', 'iso', 'iso')`,
        [env.A.tenantId],
      ),
    ).rejects.toThrow();
    await expect(
      exec(
        `insert into app.lead_enquiry_history (id, tenant_id, lead_id, outcome, source, actor)
         values ('leh_01JFXXXXXXXXXXXXXXXXXXXXXX', $1, 'lead_m113', 'FOLLOW_UP', 'LEAD_UPDATE', 'iso')`,
        [env.A.tenantId],
      ),
    ).rejects.toThrow();
    await exec(
      `insert into app.lead_enquiry_history (id, tenant_id, lead_id, outcome, reason_id, source, actor)
       values ('leh_01JNXXXXXXXXXXXXXXXXXXXXXX', $1, 'lead_m113', 'NOT_INTERESTED', $2, 'LEAD_UPDATE', 'iso')`,
      [env.A.tenantId, rateA],
    );
  });

  it('TEST-RSN-M113-04 the rollback refuses while a lead or thread uses 0113, then restores the pre-0113 state', async () => {
    await expect(exec(sql(path.join(BATCH, '113.rollback.sql')))).rejects.toThrow(/Rollback 0113 refused/);
    await exec('ROLLBACK').catch(() => undefined);
    expect(failures(await verify())).toEqual([]);
    await exec(`delete from app.lead_enquiry_history`);
    await exec(`update app.lead set enquiry_outcome = null, reason_id = null where id = 'lead_m113'`);
    await exec(sql(path.join(BATCH, '113.rollback.sql')));
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length);
    expect(
      await count(
        `select count(*) as n from information_schema.columns where table_schema = 'app' and table_name = 'lead'
            and column_name in ('enquiry_outcome', 'reason_id')`,
      ),
    ).toBe(0);
  });
});
