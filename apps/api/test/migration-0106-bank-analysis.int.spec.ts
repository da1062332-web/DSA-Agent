// P4-15 TEST-M106: rehearsal for migration 0106 (bank-statement analysis) on a throwaway Postgres (Testcontainers). Owner: Vaibhav.
// It starts from every migration except 0106, which is the hosted history (0107 onwards already applied), then applies 0106 on top: the
// verify script fails before and passes after, a second apply changes nothing, the consent purposes keep their meaning, the table rules
// and row-level security hold, and the rollback works and re-applies. The fresh name-order database is covered by the isolation suite.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M106 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000106_'))!;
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
const verify = async () => (await exec(read(path.join(BATCH, '106.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check);
const apply = () => exec(read(path.join(MIGRATIONS, M106)));
const grantCount = async () =>
  Number(
    (
      await exec(
        `select count(*)::int as n from app.role_permission where permission_code like 'bank_analysis.%'`,
      )
    ).rows[0]!.n,
  );

/** A customer, a draft application and an active consent in tenant `t`, all suffixed with `t`. */
const fixtures = (t: string, branchId: string, userId: string) => `
  INSERT INTO app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
  VALUES ('cust_m106_${t}', '${t}', 'INDIVIDUAL', 'Synthetic Borrower', '${branchId}', '${userId}', '${userId}') ON CONFLICT DO NOTHING;
  INSERT INTO app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                    sales_owner_id, created_by, updated_by)
  VALUES ('app_m106_${t}', '${t}', '${branchId}', 'cust_m106_${t}', 'HL', 3750000.00, 'SALARIED', '${userId}', '${userId}', '${userId}')
  ON CONFLICT DO NOTHING;`;

const consent = (t: string, id: string, purpose: string, target: string | null = null) => `
  INSERT INTO app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel,
                                  captured_by, captured_at)
  VALUES ('${id}', '${t}', 'CUSTOMER', 'cust_m106_${t}', '${purpose}', ${target ? `'${target}'` : 'NULL'}, 'N-2026.1', 'IN_PERSON',
          'usr_m106', now())`;

const analysis = (t: string, id: string, extra: Record<string, string> = {}) => {
  const cols = { status: `'SUBMITTED'`, vendor_reference: `'ref_${id}'`, ...extra };
  return `
  INSERT INTO app.bank_statement_analysis (id, tenant_id, application_id, document_version_ids, consent_record_id, vendor,
                                           ${Object.keys(cols).join(', ')}, created_by, updated_by)
  VALUES ('${id}', '${t}', 'app_m106_${t}', ARRAY['dver_m106_1'], 'cns_m106_bank_${t}', 'MOCK_BANKING',
          ${Object.values(cols).join(', ')}, 'usr_m106', 'usr_m106')`;
};

beforeAll(async () => {
  // Every migration except 0106, 0133 and 0179: the hosted history when 0106 was applied (0107 onwards there; 0133 was written later and
  // repairs 0106, so it is rehearsed by its own spec; 0179, F-08, was written later still and alters the table 0106 creates).
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-no0106-'));
  for (const f of readdirSync(MIGRATIONS).filter(
    (x) =>
      x.endsWith('.sql') &&
      x !== M106 &&
      !x.startsWith('20261001000133_') &&
      !x.startsWith('20261001000179_'),
  )) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  A = env.A.tenantId;
  B = env.B.tenantId;
  for (const t of [A, B])
    for (const code of ['ROLE-ORG-OWNER', 'ROLE-LOAN-OPS', 'ROLE-RM', 'ROLE-SALES-EXEC'])
      await exec(`INSERT INTO app.role (id, tenant_id, code, name, created_by)
                  VALUES ('rol_m106_${code.toLowerCase()}_${t}', '${t}', '${code}', '${code}', 'iso')
                  ON CONFLICT (tenant_id, code) DO NOTHING`);
  await exec(fixtures(A, env.A.branchId, env.A.userIds[0]!) + fixtures(B, env.B.branchId, env.B.userIds[0]!));
});

afterAll(async () => {
  await env?.stop();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('P4-15 TEST-M106 migration 0106 bank-statement analysis', () => {
  it('TEST-M106-01 on the hosted history (0107 onwards applied, 0106 not), the verify script fails before the apply', async () => {
    const failed = failures(await verify());
    expect(failed).toContain('bank_statement_analysis exists');
    expect(failed).toContain(
      'consent purposes keep the five existing values and add BANK_STATEMENT_ANALYSIS',
    );
  });

  it('TEST-M106-02 applies on top of the hosted history, and its verify passes', async () => {
    await apply();
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-M106-03 applying again changes nothing (idempotent)', async () => {
    const before = await grantCount();
    await apply();
    expect(await grantCount()).toBe(before);
    expect(failures(await verify())).toEqual([]);
    const name = await exec(`select conname from pg_constraint where conrelid = 'app.consent_record'::regclass
                              and pg_get_constraintdef(oid) like '%MARKETING%'`);
    expect(name.rows.map((r) => r.conname)).toEqual(['consent_record_purpose_check']);
  });

  it('TEST-M106-04 the five existing purposes still work, the new one is accepted, others are refused, and purpose_target still applies', async () => {
    for (const [i, p] of ['CONTACT', 'LOAN_PROCESSING', 'MARKETING'].entries())
      await exec(consent(A, `cns_m106_old${i}_${A}`, p));
    await exec(consent(A, `cns_m106_share_${A}`, 'SHARE_WITH_LENDER', 'lnd_x'));
    await exec(consent(A, `cns_m106_verify_${A}`, 'VERIFICATION_CHECK', 'PAN'));
    await exec(
      consent(A, `cns_m106_bank_${A}`, 'BANK_STATEMENT_ANALYSIS') +
        ';' +
        consent(B, `cns_m106_bank_${B}`, 'BANK_STATEMENT_ANALYSIS'),
    );
    await expect(exec(consent(A, `cns_m106_bad_${A}`, 'SOMETHING_ELSE'))).rejects.toThrow(
      /consent_record_purpose_check/,
    );
    await expect(exec(consent(A, `cns_m106_share2_${A}`, 'SHARE_WITH_LENDER'))).rejects.toThrow(
      /check constraint/,
    );
  });

  it('TEST-M106-05 the table refuses a full account number, a summary before completion, and an unexplained failure', async () => {
    await exec(analysis(A, 'bsa_m106_ok'));
    await expect(
      exec(
        analysis(A, 'bsa_m106_acct', {
          status: `'COMPLETED'`,
          completed_at: 'now()',
          account_last4: `'501001234567'`,
        }),
      ),
    ).rejects.toThrow(/check constraint/);
    await exec(
      analysis(A, 'bsa_m106_done', {
        status: `'COMPLETED'`,
        completed_at: 'now()',
        account_last4: `'4567'`,
        avg_balance_paise: '4230000',
        bounce_count: '3',
      }),
    );
    await expect(exec(analysis(A, 'bsa_m106_early', { avg_balance_paise: '100' }))).rejects.toThrow(
      /summary_check/,
    );
    await expect(exec(analysis(A, 'bsa_m106_nodate', { status: `'COMPLETED'` }))).rejects.toThrow(
      /completed_check/,
    );
    await expect(exec(analysis(A, 'bsa_m106_fail', { status: `'FAILED'` }))).rejects.toThrow(/failed_check/);
    await expect(
      exec(analysis(A, 'bsa_m106_dupe', { vendor_reference: `'ref_bsa_m106_ok'` })),
    ).rejects.toThrow(/vendor_ref_uq/);
    await expect(
      exec(analysis(A, 'bsa_m106_nodocs').replace(`ARRAY['dver_m106_1']`, `ARRAY[]::text[]`)),
    ).rejects.toThrow(/check constraint/);
  });

  it('TEST-M106-06 row-level security: the API role sees only its own tenant, cannot write into another, and cannot delete', async () => {
    await exec(analysis(B, 'bsa_m106_b'));
    const api = new pg.Client({ connectionString: env.apiDatabaseUrl });
    await api.connect();
    try {
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [A]);
      const seen = await api.query(
        `SELECT id FROM app.bank_statement_analysis WHERE id IN ('bsa_m106_ok','bsa_m106_b')`,
      );
      expect(seen.rows.map((r) => r.id)).toEqual(['bsa_m106_ok']);
      await expect(api.query(analysis(B, 'bsa_m106_cross'))).rejects.toThrow(/row-level security/);
      await api.query('ROLLBACK');

      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [A]);
      await expect(
        api.query(`DELETE FROM app.bank_statement_analysis WHERE id = 'bsa_m106_ok'`),
      ).rejects.toThrow(/permission denied/);
      await api.query('ROLLBACK');
    } finally {
      await api.end();
    }
  });

  it('TEST-M106-07 only Loan operations and the DSA owner can run, only the RM can read, and the Sales executive gets neither', async () => {
    const held =
      await exec(`select r.code, rp.permission_code from app.role_permission rp join app.role r on r.id = rp.role_id
                              where rp.permission_code like 'bank_analysis.%' and r.tenant_id = '${A}' order by 1, 2`);
    expect(held.rows.map((r) => `${r.code} ${r.permission_code}`)).toEqual([
      'ROLE-LOAN-OPS bank_analysis.run',
      'ROLE-ORG-OWNER bank_analysis.run',
      'ROLE-RM bank_analysis.read',
    ]);
  });

  it('TEST-M106-08 the rollback refuses while data exists, then restores the five purposes, and the migration applies again', async () => {
    await expect(exec(read(path.join(BATCH, '106.rollback.sql')))).rejects.toThrow(/Rollback 0106 refused/);
    await exec(`ROLLBACK`).catch(() => undefined);
    await exec(`DELETE FROM app.bank_statement_analysis`);
    // consent_record is append-only, so once a BANK_STATEMENT_ANALYSIS consent exists the rollback can never run. That is intended.
    await expect(exec(read(path.join(BATCH, '106.rollback.sql')))).rejects.toThrow(/Rollback 0106 refused/);
    await exec(`ROLLBACK`).catch(() => undefined);
    // Simulate a database that never recorded one: the test removes them with triggers bypassed (admin-only, throwaway container).
    await exec(`SET session_replication_role = replica;
                DELETE FROM app.consent_record WHERE purpose = 'BANK_STATEMENT_ANALYSIS';
                SET session_replication_role = origin`);
    await exec(read(path.join(BATCH, '106.rollback.sql')));
    const failed = failures(await verify());
    expect(failed).toContain('bank_statement_analysis exists');
    await expect(exec(consent(A, `cns_m106_after_${A}`, 'BANK_STATEMENT_ANALYSIS'))).rejects.toThrow(
      /consent_record_purpose_check/,
    );
    const def =
      await exec(`select pg_get_constraintdef(oid) as d from pg_constraint where conrelid = 'app.consent_record'::regclass
                             and pg_get_constraintdef(oid) like '%MARKETING%'`);
    for (const p of ['CONTACT', 'LOAN_PROCESSING', 'SHARE_WITH_LENDER', 'VERIFICATION_CHECK', 'MARKETING'])
      expect(String(def.rows[0]!.d)).toContain(`'${p}'`);
    await apply();
    expect(failures(await verify())).toEqual([]);
  });
});
