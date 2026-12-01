// TEST-ACL-M156: rehearsal for migration 0156 (the Telecaller role loses lead.qualify, task P3-01 follow-up). Built from every migration
// before 0156; a Telecaller, an RM and a platform-tenant Telecaller are given lead grants; then verify FAILs, 0156 applies (twice), verify
// passes, only the Telecaller's lead.qualify went, and the rollback refuses without the snapshot and restores from it. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M156 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000156_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';

const exec = async (text: string) => {
  const result = await env.admin.query(text);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(BATCH, '156.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL');
const grants = async (roleId: string) =>
  (
    await exec(
      `select permission_code from app.role_permission where role_id = '${roleId}' order by permission_code`,
    )
  ).rows.map((r) => r.permission_code);

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0156-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000156')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  const a = env.A.tenantId;
  await exec(`insert into app.role (id, tenant_id, code, name, created_by) values
                ('role_m156_tc', '${a}', 'ROLE-SALES-EXEC', 'Telecaller', 'iso'),
                ('role_m156_rm', '${a}', 'ROLE-RM', 'Relationship manager', 'iso')
              on conflict (tenant_id, code) do nothing`);
  for (const [role, codes] of [
    ['role_m156_tc', ['lead.read', 'lead.create', 'lead.update', 'lead.qualify']],
    ['role_m156_rm', ['lead.read', 'lead.update', 'lead.qualify']],
  ] as const) {
    for (const code of codes) {
      await exec(`insert into app.role_permission (tenant_id, role_id, permission_code)
                  values ('${a}', '${role}', '${code}') on conflict do nothing`);
    }
  }
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-ACL-M156 migration 0156 rehearsal', () => {
  it('TEST-ACL-M156-01 before the apply the Telecaller check FAILs', async () => {
    const rows = await verify();
    expect(rows.find((r) => r.check.startsWith('no customer-tenant Telecaller'))?.result).toBe('FAIL');
  });

  it('TEST-ACL-M156-02 the rollback refuses without the snapshot', async () => {
    await expect(exec(sql(path.join(BATCH, '156.rollback.sql')))).rejects.toThrow(/pre-0156 snapshot/);
  });

  it('TEST-ACL-M156-03 applying 0156 (twice) removes only the Telecaller lead.qualify, and verify passes', async () => {
    await exec(`create schema if not exists dsa_backup;
                create table dsa_backup.role_permission_pre_m156 as select * from app.role_permission`);
    await exec(sql(path.join(MIGRATIONS, M156)));
    await exec(sql(path.join(MIGRATIONS, M156)));
    expect(failures(await verify())).toEqual([]);
    expect(await grants('role_m156_tc')).toEqual(['lead.create', 'lead.read', 'lead.update']);
    expect(await grants('role_m156_rm')).toEqual(['lead.qualify', 'lead.read', 'lead.update']);
  });

  it('TEST-ACL-M156-04 the rollback restores the snapshot grant, and only that', async () => {
    await exec(sql(path.join(BATCH, '156.rollback.sql')));
    expect(await grants('role_m156_tc')).toEqual(['lead.create', 'lead.qualify', 'lead.read', 'lead.update']);
    expect(await grants('role_m156_rm')).toEqual(['lead.qualify', 'lead.read', 'lead.update']);
  });
});
