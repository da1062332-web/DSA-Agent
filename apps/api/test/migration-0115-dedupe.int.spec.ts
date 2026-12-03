// TEST-DDP-M115: rehearsal for migration 0115 (dedupe depth, task P4-03). The database is built from the migrations before 0115 (the
// two isolation tenants already exist), with one lead review written the old way; then the verify script FAILs, 0115 is applied (and
// re-applied: it is idempotent), the verify script passes, the old review reads as a mobile match without being rewritten, the
// database refuses what it must, and the rollback script refuses while data depends on 0115 and restores the pre-0115 state once none
// does. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M115 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000115_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');
const C1 = 'cust_m115_a';
const C2 = 'cust_m115_b';
const PAIR = 'a'.repeat(64);

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';

const exec = async (text: string, values?: unknown[]) => {
  const result = await env.admin.query(text, values);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(BATCH, '115.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL');
const refuses = async (text: string, values: unknown[] = []) => {
  await exec('savepoint s');
  await expect(exec(text, values)).rejects.toThrow();
  await exec('rollback to savepoint s');
};
const review = async () =>
  (await exec(`select lock_version, updated_at from app.duplicate_review where id = 'dup_m115'`)).rows[0];

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0115-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000115')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  const a = env.A;
  for (const [id, mobile, hash] of [
    ['lead_m115_a', '+919876500151', '0151'],
    ['lead_m115_b', '+919876500152', '0152'],
  ]) {
    await exec(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                             owner_user_id, created_by, updated_by)
       values ($1, $2, $3, 'Synthetic Lead', $4, decode($5, 'hex'), 'PL', 'WEBSITE', $6, 'iso', 'iso')`,
      [id, a.tenantId, a.branchId, mobile, hash, a.userIds[0]],
    );
  }
  await exec(
    `insert into app.duplicate_review (id, tenant_id, left_id, right_id, classification, pair_hash, created_by, updated_by)
     values ('dup_m115', $1, 'lead_m115_a', 'lead_m115_b', 'EXACT', 'lead_m115_a:lead_m115_b', 'iso', 'iso')`,
    [a.tenantId],
  );
  for (const id of [C1, C2]) {
    await exec(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', 'Synthetic Customer', $3, 'iso', 'iso')`,
      [id, a.tenantId, a.branchId],
    );
  }
}, 240_000);
afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-DDP-M115 migration 0115 rehearsal', () => {
  it('TEST-DDP-M115-01 before the apply every verify row FAILs', async () => {
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length);
  });

  it('TEST-DDP-M115-02 applying 0115 passes every verify row; a second run changes nothing; the old review reads MOBILE unrewritten', async () => {
    const before = await review();
    await exec(sql(path.join(MIGRATIONS, M115)));
    expect(failures(await verify()), JSON.stringify(await verify())).toEqual([]);
    await exec(sql(path.join(MIGRATIONS, M115)));
    expect(failures(await verify())).toEqual([]);
    expect(await review()).toEqual(before);
    expect((await exec(`select match_reasons from app.duplicate_review where id = 'dup_m115'`)).rows).toEqual(
      [{ match_reasons: ['MOBILE'] }],
    );
  });

  it('TEST-DDP-M115-03 the database refuses bad reasons, unordered or repeated customer pairs, unexplained decisions, raw references', async () => {
    const t = env.A.tenantId;
    await exec(
      `insert into app.customer_duplicate_review (id, tenant_id, left_customer_id, right_customer_id, match_reasons, pair_hash,
                                                  created_by, updated_by)
       values ('cdr_01JP403M115REV1EWX00000000', $1, $2, $3, '{PAN}', $4, 'iso', 'iso')`,
      [t, C1, C2, PAIR],
    );
    await exec('begin');
    await refuses(`update app.duplicate_review set match_reasons = '{PAN}' where id = 'dup_m115'`);
    await refuses(`update app.duplicate_review set match_reasons = '{}' where id = 'dup_m115'`);
    await refuses(
      `insert into app.customer_duplicate_review (id, tenant_id, left_customer_id, right_customer_id, match_reasons, pair_hash,
                                                  created_by, updated_by)
       values ('cdr_01JP403M115REV1EWX00000001', $1, $2, $3, '{PAN}', $4, 'iso', 'iso')`,
      [t, C2, C1, 'b'.repeat(64)],
    );
    await refuses(
      `insert into app.customer_duplicate_review (id, tenant_id, left_customer_id, right_customer_id, match_reasons, pair_hash,
                                                  created_by, updated_by)
       values ('cdr_01JP403M115REV1EWX00000002', $1, $2, $3, '{PAN}', $4, 'iso', 'iso')`,
      [t, C1, C2, PAIR],
    );
    await refuses(
      `update app.customer_duplicate_review set status = 'DISMISSED', resolved_at = now(), resolved_by = 'iso'
        where pair_hash = $1`,
      [PAIR],
    );
    await refuses(`update app.customer_duplicate_review set status = 'MERGED' where pair_hash = $1`, [PAIR]);
    await refuses(
      `insert into app.dedupe_result (id, tenant_id, source, subject_type, subject_id, outcome, checked_at, recorded_by)
       values ('ddr_01JP403M115RESXY0000000000', $1, 'INTERNAL', 'LEAD', 'lead_m115_b', 'MATCH', now(), 'iso')`,
      [t],
    );
    await refuses(
      `insert into app.dedupe_result (id, tenant_id, source, subject_type, subject_id, outcome, reference_masked, checked_at,
                                      recorded_by)
       values ('ddr_01JP403M115RESXY0000000001', $1, 'INTERNAL', 'LEAD', 'lead_m115_b', 'CLEAR', '****1234', now(), 'iso')`,
      [t],
    );
    await refuses(`update app.lead set birth_year = 1800 where id = 'lead_m115_a'`);
    await exec(`update app.lead set birth_year = 1990 where id = 'lead_m115_a'`);
    await exec('rollback');
  });

  it('TEST-DDP-M115-04 the rollback refuses while 0115 data exists; with none it restores the pre-0115 state and keeps old reviews', async () => {
    await exec(
      `insert into app.dedupe_result (id, tenant_id, source, subject_type, subject_id, outcome, match_reasons, matched_ids, checked_at,
                                      recorded_by)
       values ('ddr_01JP403M115RESXY0000000002', $1, 'INTERNAL', 'LEAD', 'lead_m115_b', 'MATCH', '{MOBILE}', '{lead_m115_a}', now(), 'iso')`,
      [env.A.tenantId],
    );
    await expect(exec(sql(path.join(BATCH, '115.rollback.sql')))).rejects.toThrow(/0115 rollback refused/);
    await exec('rollback').catch(() => undefined);
    expect(failures(await verify())).toEqual([]);
    // Synthetic rehearsal data only: the superuser clears it (the API role may not delete).
    await exec(`alter table app.dedupe_result disable trigger dedupe_result_append_only`);
    await exec(`delete from app.dedupe_result`);
    await exec(`delete from app.customer_duplicate_review`);
    await exec(sql(path.join(BATCH, '115.rollback.sql')));
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length);
    expect((await exec(`select id, status from app.duplicate_review where id = 'dup_m115'`)).rows).toEqual([
      { id: 'dup_m115', status: 'OPEN' },
    ]);
  });
});
