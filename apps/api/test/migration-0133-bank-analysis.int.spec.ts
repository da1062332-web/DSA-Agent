// P4-15 TEST-M133: rehearsal for migration 0133 on a throwaway Postgres (Testcontainers). Owner: Vaibhav.
// It starts from every migration except 0133, applies 0133: verify fails before and passes after, a second apply changes nothing, a
// PROVIDER document version is accepted, the run holders can read, and the rollback refuses while a provider file exists, then works.
// It also rehearses the order repair: on a database where 0106 ran after 0130 (BUREAU_PULL lost), 0133 puts BUREAU_PULL back.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M106 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000106_'))!;
const M133 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000133_'))!;
const read = (p: string) => readFileSync(p, 'utf8');

type Row = { check: string; result: string };
let env: IsolationEnv;
let tmp = '';
let A = '';

const exec = async (text: string) => {
  const result = await env.admin.query(text);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(read(path.join(BATCH, '133.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check);
const apply = () => exec(read(path.join(MIGRATIONS, M133)));
const purposes = async () =>
  String(
    (
      await exec(`select pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'app.consent_record'::regclass and contype = 'c'
                    and pg_get_constraintdef(oid) like '%''MARKETING''%' and pg_get_constraintdef(oid) not like '%purpose_target%'`)
    ).rows[0]!.d,
  );
const providerVersion = (id: string) => `
  insert into app.document (id, tenant_id, owner_type, owner_id, document_type_code, created_by, updated_by)
  values ('doc_${id}', '${A}', 'APPLICATION', 'app_m133', 'BANK_ANALYSIS_REPORT', 'usr_m133', 'usr_m133');
  insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes, detected_mime,
                                    scan_status, uploaded_by, uploaded_via)
  values ('${id}', '${A}', 'doc_${id}', 1, 'k/${id}', 'report.pdf', repeat('b', 64), 10, 'application/pdf', 'CLEAN', 'usr_m133', 'PROVIDER')`;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-no0133-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x !== M133)) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  A = env.A.tenantId;
  for (const code of ['ROLE-ORG-OWNER', 'ROLE-LOAN-OPS', 'ROLE-RM', 'ROLE-SALES-EXEC'])
    await exec(`INSERT INTO app.role (id, tenant_id, code, name, created_by)
                VALUES ('rol_m133_${code.toLowerCase()}', '${A}', '${code}', '${code}', 'iso') ON CONFLICT (tenant_id, code) DO NOTHING`);
  // 0106 granted run/read when it ran; the roles above are new, so give them what 0106 would have.
  await exec(read(path.join(MIGRATIONS, M106)));
}, 240_000);

afterAll(async () => {
  await env?.stop();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('P4-15 TEST-M133 migration 0133', () => {
  it('TEST-M133-01 before the apply, the PROVIDER and read-grant rows FAIL, and a PROVIDER version is refused', async () => {
    const failed = failures(await verify());
    expect(failed).toContain(
      'document_version.uploaded_via accepts PROVIDER and keeps the four earlier values',
    );
    expect(failed).toContain(
      'every non-platform Loan operations and DSA owner role holds bank_analysis.read',
    );
    await expect(exec(providerVersion('dvr_m133_early'))).rejects.toThrow(/check constraint/);
  });

  it('TEST-M133-02 the order repair: when 0106 ran after 0130 and lost BUREAU_PULL, 0133 restores it and keeps every other value', async () => {
    // 0130 is applied in this database; re-running 0106 recreates its fixed list, as on a database that applied 0130 first.
    await exec(`alter table app.consent_record drop constraint consent_record_purpose_check`);
    await exec(`alter table app.consent_record add constraint consent_record_purpose_check check (purpose in
                ('CONTACT','LOAN_PROCESSING','SHARE_WITH_LENDER','VERIFICATION_CHECK','MARKETING','BANK_STATEMENT_ANALYSIS'))`);
    expect(await purposes()).not.toContain("'BUREAU_PULL'");
    expect(failures(await verify())).toContain('BUREAU_PULL is allowed wherever migration 0130 is applied');
    await apply();
    const after = await purposes();
    for (const p of [
      'CONTACT',
      'LOAN_PROCESSING',
      'SHARE_WITH_LENDER',
      'VERIFICATION_CHECK',
      'MARKETING',
      'BANK_STATEMENT_ANALYSIS',
      'BUREAU_PULL',
    ])
      expect(after, p).toContain(`'${p}'`);
  });

  it('TEST-M133-03 after the apply every verify row PASSes; a second apply changes nothing', async () => {
    expect(failures(await verify())).toEqual([]);
    const before = await purposes();
    const grants = (await exec(`select count(*)::int n from app.role_permission`)).rows[0]!.n;
    await apply();
    expect(await purposes()).toBe(before);
    expect((await exec(`select count(*)::int n from app.role_permission`)).rows[0]!.n).toBe(grants);
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-M133-04 Loan operations, the DSA owner and the RM read; the Sales executive does not', async () => {
    const held = await exec(`select r.code from app.role_permission rp join app.role r on r.id = rp.role_id
                              where rp.permission_code = 'bank_analysis.read' and r.tenant_id = '${A}' order by 1`);
    expect(held.rows.map((r) => r.code)).toEqual(['ROLE-LOAN-OPS', 'ROLE-ORG-OWNER', 'ROLE-RM']);
  });

  it('TEST-M133-05 a PROVIDER version is accepted; the rollback refuses while one exists, then restores the four values', async () => {
    await exec(providerVersion('dvr_m133_ok'));
    await expect(exec(read(path.join(BATCH, '133.rollback.sql')))).rejects.toThrow(/Rollback 0133 refused/);
    await exec('ROLLBACK').catch(() => undefined);
    await exec(`SET session_replication_role = replica;
                DELETE FROM app.document_version WHERE id = 'dvr_m133_ok'; DELETE FROM app.document WHERE id = 'doc_dvr_m133_ok';
                SET session_replication_role = origin`);
    await exec(read(path.join(BATCH, '133.rollback.sql')));
    const failed = failures(await verify());
    expect(failed).toContain(
      'document_version.uploaded_via accepts PROVIDER and keeps the four earlier values',
    );
    const rm =
      await exec(`select count(*)::int n from app.role_permission rp join app.role r on r.id = rp.role_id
                            where r.code = 'ROLE-RM' and rp.permission_code = 'bank_analysis.read' and r.tenant_id = '${A}'`);
    expect(rm.rows[0]!.n).toBe(1);
    await apply();
    expect(failures(await verify())).toEqual([]);
  });
});
