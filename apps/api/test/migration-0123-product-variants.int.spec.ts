// P4-04 TEST-M123: rehearsal for migration 0123 (product variants) on a throwaway Postgres (Testcontainers). Owner: Dipanshu.
// Applies every migration before 0123 plus one application, checks the verify script fails, applies 0123, checks it passes, re-applies
// (idempotent), proves the old application reads as FRESH, the variant constraints and row-level security, then rolls back and
// re-applies. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M123 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000123_'))!;
const read = (p: string) => readFileSync(p, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';
const APP = 'app_m123_old';

const exec = async (text: string, values: unknown[] = []) => {
  const result = await env.admin.query(text, values);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(read(path.join(BATCH, '123.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check);
const apply = () => exec(read(path.join(MIGRATIONS, M123)));

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0123-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000123')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  const t = env.A;
  // A disbursed file needs a product version (the T-APP-01 guard): one synthetic lender, product and version.
  await exec(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ('lnd_var', $1, 'Synthetic Bank', 'BANK', 'iso', 'iso')`,
    [t.tenantId],
  );
  await exec(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
     values ('prd_var', $1, 'lnd_var', 'Synthetic PL', 'PL', '{SALARIED}', false, 'iso', 'iso')`,
    [t.tenantId],
  );
  await exec(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                           tenure_min_months, tenure_max_months, created_by)
     values ('prv_var', $1, 'prd_var', 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, 'iso')`,
    [t.tenantId],
  );
  await exec(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ('cust_m123', $1, 'INDIVIDUAL', 'Synthetic Old File', $2, 'iso', 'iso')`,
    [t.tenantId, t.branchId],
  );
  await exec(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                       status, sales_owner_id, product_version_id, created_by, updated_by)
     values ($1, $2, $3, 'cust_m123', 'PL', 300000, 'SALARIED', 'DISBURSED', $4, 'prv_var', 'iso', 'iso')`,
    [APP, t.tenantId, t.branchId, t.userIds[0]],
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('P4-04 TEST-M123 migration 0123 product variants', () => {
  it('TEST-M123-01 the verify script fails before the apply', async () => {
    expect(failures(await verify())).toContain(
      'application_transfer_detail and application_insurance_line exist',
    );
  });

  it('TEST-M123-02 applies, its verify passes, applying again changes nothing, and the existing application reads as FRESH', async () => {
    await apply();
    expect(failures(await verify())).toEqual([]);
    await apply();
    expect(failures(await verify())).toEqual([]);
    const { rows } = await exec(
      `select product_variant, top_up_of_application_id from app.loan_application where id = $1`,
      [APP],
    );
    expect(rows[0]).toEqual({ product_variant: 'FRESH', top_up_of_application_id: null });
  });

  it('TEST-M123-03 the variant constraints: TOP_UP exactly with a parent, never itself; one transfer per file; category follows type', async () => {
    const t = env.A;
    const insertApp = (id: string, variant: string, parent: string | null) =>
      exec(
        `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                           status, sales_owner_id, product_variant, top_up_of_application_id, created_by, updated_by)
         values ($1, $2, $3, 'cust_m123', 'PL', 100000, 'SALARIED', 'DRAFT', $4, $5, $6, 'iso', 'iso')`,
        [id, t.tenantId, t.branchId, t.userIds[0], variant, parent],
      );
    await insertApp('app_m123_topup', 'TOP_UP', APP);
    await expect(insertApp('app_m123_bad1', 'TOP_UP', null)).rejects.toThrow(/check/i);
    await expect(insertApp('app_m123_bad2', 'FRESH', APP)).rejects.toThrow(/check/i);
    await expect(insertApp('app_m123_bad3', 'LOAN_AGAINST_X', null)).rejects.toThrow(/check/i);
    await expect(insertApp('app_m123_self', 'TOP_UP', 'app_m123_self')).rejects.toThrow(/check|foreign/i);
    await expect(insertApp('app_m123_bad4', 'TOP_UP', 'app_not_there')).rejects.toThrow(/foreign key/i);

    const transfer = (id: string) =>
      exec(
        `insert into app.application_transfer_detail (id, tenant_id, application_id, existing_lender_name, outstanding_principal,
                                                      current_emi, months_paid, created_by, updated_by)
         values ($1, $2, 'app_m123_topup', 'Synthetic Finance', 400000, 12500, 18, 'iso', 'iso')`,
        [id, t.tenantId],
      );
    await transfer('btd_m123_1');
    await expect(transfer('btd_m123_2')).rejects.toThrow(/unique|duplicate/i);
    const line = (id: string, type: string, category: string) =>
      exec(
        `insert into app.application_insurance_line (id, tenant_id, application_id, insurance_type, commission_category, premium,
                                                     provider, created_by)
         values ($1, $2, $3, $4, $5, 8500, 'Synthetic Life', 'iso')`,
        [id, t.tenantId, APP, type, category],
      );
    await line('ins_m123_1', 'CREDIT_LIFE', 'INS_CREDIT_LIFE');
    await expect(line('ins_m123_2', 'CREDIT_LIFE', 'INS_HEALTH')).rejects.toThrow(/check/i);
  });

  it('TEST-M123-04 row-level security: the API role sees only its own tenant, and may not delete an insurance line', async () => {
    const api = new pg.Client({ connectionString: env.apiDatabaseUrl });
    await api.connect();
    try {
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [env.A.tenantId]);
      expect(
        (await api.query(`SELECT id FROM app.application_insurance_line`)).rows.map((r) => r.id),
      ).toEqual(['ins_m123_1']);
      await expect(api.query(`DELETE FROM app.application_insurance_line`)).rejects.toThrow(
        /permission denied/,
      );
      await api.query('ROLLBACK');
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [env.B.tenantId]);
      expect((await api.query(`SELECT id FROM app.application_transfer_detail`)).rows).toEqual([]);
      expect((await api.query(`SELECT id FROM app.application_insurance_line`)).rows).toEqual([]);
      await api.query('ROLLBACK');
    } finally {
      await api.end();
    }
  });

  it('TEST-M123-05 the rollback removes the tables and columns, and the migration applies again afterwards', async () => {
    await exec(read(path.join(BATCH, '123.rollback.sql')));
    expect(failures(await verify())).toContain(
      'application_transfer_detail and application_insurance_line exist',
    );
    const { rows } = await exec(
      `select count(*)::int as n from information_schema.columns
        where table_schema = 'app' and table_name = 'loan_application' and column_name in ('product_variant', 'top_up_of_application_id')`,
    );
    expect(rows[0]!.n).toBe(0);
    await apply();
    expect(failures(await verify())).toEqual([]);
  });
});
