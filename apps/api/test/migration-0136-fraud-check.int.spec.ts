// TEST-FRD-M136: rehearsal for migration 0136 (the fraud and risk check, task P4-16).
// The database is built from the migrations before 0136; then the verify script FAILs, 0136 is applied (a second run changes nothing), the verify
// script passes, the rollback removes everything while both tables are empty and the apply runs again, the new rules are exercised (as the superuser
// and as dsa_api under row-level security), and the rollback is refused once a row exists. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const TOOLS = path.join(ROOT, 'tools/sql/0136');
const M136 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000136_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check_name: string; result: string };
let env: IsolationEnv;
let tmp = '';
let A = '';
let B = '';
let user = '';
let branch = '';

const exec = async (text: string, params?: unknown[]) => {
  const result = await env.admin.query(text, params);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(TOOLS, 'verify.sql')))).rows as unknown as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check_name);

/** Runs a statement inside a transaction that is always rolled back: proves a row is accepted or refused and leaves nothing. */
async function attempt(statement: string): Promise<'ok' | string> {
  try {
    await exec(`begin; ${statement}; rollback;`);
    return 'ok';
  } catch (err) {
    await exec('rollback').catch(() => undefined);
    return (err as Error).message;
  }
}

const KEY = (n: string) => `decode(repeat('${n}', 32), 'hex')`;
let counter = 0;
const entry = (
  id: string,
  over: {
    tenantId?: string;
    kind?: string;
    key?: string;
    hint?: string;
    reason?: string;
    active?: boolean;
    source?: string;
  } = {},
) => {
  counter += 1;
  return `insert into app.negative_list (id, tenant_id, kind, match_key, display_hint, reason, source, active, created_by, updated_by)
          values ('${id}', '${over.tenantId ?? A}', '${over.kind ?? 'MOBILE'}', ${over.key ?? KEY(String(10 + counter))}, '${over.hint ?? '+91 ****** 3210'}',
                  '${over.reason ?? 'Known bad actor'}', '${over.source ?? 'MANUAL'}', ${over.active ?? true}, '${user}', '${user}')`;
};

interface CheckOver {
  tenantId?: string;
  applicationId?: string;
  customerId?: string;
  status?: string;
  band?: string;
  internal?: string;
  vendorStatus?: string;
  vendorBand?: string | null;
  hits?: string;
  signature?: string;
  hold?: boolean;
  override?: { reason: string; by: string; at: string };
  trigger?: string;
}
const check = (id: string, over: CheckOver = {}) => {
  const vendorStatus = over.vendorStatus ?? 'NOT_CONFIGURED';
  const vendorBand = over.vendorBand === undefined ? (vendorStatus === 'OK' ? 'LOW' : null) : over.vendorBand;
  return `insert into app.fraud_check (id, tenant_id, application_id, customer_id, trigger, status, band, internal_band, vendor_status, vendor_provider, vendor_band, hits, signature,
                                       hold_applied, checked_at, override_reason, overridden_by, overridden_at, created_by, updated_by)
          values ('${id}', '${over.tenantId ?? A}', '${over.applicationId ?? 'app_m136_1'}', '${over.customerId ?? 'cust_m136'}', '${over.trigger ?? 'MANUAL'}',
                  '${over.status ?? 'COMPLETE'}', '${over.band ?? 'LOW'}', '${over.internal ?? 'LOW'}', '${vendorStatus}', ${vendorStatus === 'OK' || vendorStatus === 'ERROR' ? "'FRAUD_REST'" : 'null'},
                  ${vendorBand === null ? 'null' : `'${vendorBand}'`}, '${over.hits ?? '[]'}'::jsonb, '${over.signature ?? 'a'.repeat(64)}',
                  ${over.hold ?? false}, now(), ${over.override ? `'${over.override.reason}'` : 'null'}, ${over.override ? `'${over.override.by}'` : 'null'},
                  ${over.override ? `'${over.override.at}'::timestamptz` : 'null'}, '${user}', '${user}')`;
};

const holds = async (role: string, code: string) =>
  (
    await exec(`select count(*)::int as n from app.role_permission rp join app.role r on r.tenant_id = rp.tenant_id and r.id = rp.role_id
                 where r.tenant_id = '${A}' and r.code = '${role}' and rp.permission_code = '${code}'`)
  ).rows[0]!.n as number;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0136-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000136')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  A = env.A.tenantId;
  B = env.B.tenantId;
  user = env.A.userIds[0]!;
  branch = env.A.branchId;
  await exec(`
    INSERT INTO app.role (id, tenant_id, code, name, is_template, created_by) VALUES
      ('rol_m136_rm_${A}', '${A}', 'ROLE-RM', 'Relationship manager', false, 'iso'),
      ('rol_m136_ops_${A}', '${A}', 'ROLE-LOAN-OPS', 'Loan operations', false, 'iso'),
      ('rol_m136_cmp_${A}', '${A}', 'ROLE-COMPLIANCE', 'Compliance', false, 'iso'),
      ('rol_m136_own_${A}', '${A}', 'ROLE-ORG-OWNER', 'DSA owner', false, 'iso')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
    VALUES ('cust_m136', '${A}', 'INDIVIDUAL', 'Synthetic Person', '${branch}', '${user}', '${user}'),
           ('cust_m136_b', '${B}', 'INDIVIDUAL', 'Synthetic Other', '${env.B.branchId}', '${env.B.userIds[0]}', '${env.B.userIds[0]}');
    INSERT INTO app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months, applicant_type, status, sales_owner_id, created_by, updated_by)
    VALUES ('app_m136_1', '${A}', '${branch}', 'cust_m136', 'PL', 500000.00, 36, 'SALARIED', 'DRAFT', '${user}', '${user}', '${user}'),
           ('app_m136_2', '${A}', '${branch}', 'cust_m136', 'PL', 200000.00, 24, 'SALARIED', 'DRAFT', '${user}', '${user}', '${user}'),
           ('app_m136_b', '${B}', '${env.B.branchId}', 'cust_m136_b', 'PL', 100000.00, 12, 'SALARIED', 'DRAFT', '${env.B.userIds[0]}', '${env.B.userIds[0]}', '${env.B.userIds[0]}');
  `);
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-FRD-M136 migration 0136 rehearsal', () => {
  it('TEST-FRD-M136-01 before the apply: the tables and the permission codes are absent, and the verify script FAILs', async () => {
    expect(
      (await exec(`select to_regclass('app.fraud_check') as t, to_regclass('app.negative_list') as n`))
        .rows[0],
    ).toEqual({
      t: null,
      n: null,
    });
    expect(
      (await exec(`select count(*)::int as n from app.permission where code like 'fraud.%'`)).rows[0]!.n,
    ).toBe(0);
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(8);
  });

  it('TEST-FRD-M136-02 applying 0136 leaves every verify row PASS, and a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M136)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);
    const state = async () => ({
      guard: (await exec(`select pg_get_functiondef('app.fraud_check_guard'::regproc) as def`)).rows[0]!.def,
      grants: (
        await exec(`select count(*)::int as n from app.role_permission where permission_code like 'fraud.%'`)
      ).rows[0]!.n,
      indexes: (
        await exec(
          `select indexname from pg_indexes where schemaname = 'app' and indexname in ('fraud_check_application_idx','negative_list_active_idx','loan_application_customer_created_idx','customer_address_live_pincode_idx') order by 1`,
        )
      ).rows,
    });
    const before = await state();
    await exec(sql(path.join(MIGRATIONS, M136)));
    expect(await state()).toEqual(before);
    expect(before.indexes).toHaveLength(4);
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-FRD-M136-03 the grants are exactly the five pairs, and the codes are in the catalogue as M-136', async () => {
    for (const [role, code] of [
      ['ROLE-LOAN-OPS', 'fraud.read'],
      ['ROLE-COMPLIANCE', 'fraud.read'],
      ['ROLE-ORG-OWNER', 'fraud.read'],
      ['ROLE-ORG-OWNER', 'fraud.override'],
      ['ROLE-COMPLIANCE', 'fraud.override'],
    ] as const) {
      expect(await holds(role, code), `${role} ${code}`).toBe(1);
    }
    // Loan operations reads and cannot override; the RM holds neither.
    expect(await holds('ROLE-LOAN-OPS', 'fraud.override')).toBe(0);
    expect(await holds('ROLE-RM', 'fraud.read')).toBe(0);
    expect(await holds('ROLE-RM', 'fraud.override')).toBe(0);
    expect(
      (
        await exec(
          `select count(*)::int as n from app.role_permission where tenant_id = '${A}' and permission_code like 'fraud.%'`,
        )
      ).rows[0]!.n,
    ).toBe(5);
    expect(
      (await exec(`select code, introduced_in from app.permission where code like 'fraud.%' order by code`))
        .rows,
    ).toEqual([
      { code: 'fraud.override', introduced_in: 'M-136' },
      { code: 'fraud.read', introduced_in: 'M-136' },
    ]);
  });

  it('TEST-FRD-M136-04 while both tables are empty the rollback removes everything, the verify script FAILs again, and the apply runs again', async () => {
    await exec(sql(path.join(TOOLS, 'rollback.sql')));
    expect(
      (await exec(`select to_regclass('app.fraud_check') as t, to_regclass('app.negative_list') as n`))
        .rows[0],
    ).toEqual({
      t: null,
      n: null,
    });
    expect(
      (await exec(`select count(*)::int as n from app.permission where code like 'fraud.%'`)).rows[0]!.n,
    ).toBe(0);
    expect(
      (await exec(`select count(*)::int as n from app.role_permission where permission_code like 'fraud.%'`))
        .rows[0]!.n,
    ).toBe(0);
    expect(
      (
        await exec(
          `select count(*)::int as n from pg_indexes where schemaname = 'app' and indexname in ('loan_application_customer_created_idx','customer_address_live_pincode_idx')`,
        )
      ).rows[0]!.n,
    ).toBe(0);
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(8);
    await exec(sql(path.join(MIGRATIONS, M136)));
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-FRD-M136-05 the negative list holds a keyed hash and a masked hint: a raw mobile, a raw PAN, a short key and an unknown kind are refused', async () => {
    expect(await attempt(entry('nlt_ok'))).toBe('ok');
    expect(await attempt(entry('nlt_pan', { kind: 'PAN', hint: 'ABCDE****F' }))).toBe('ok');
    expect(await attempt(entry('nlt_emp', { kind: 'EMPLOYER', hint: 'Acme Traders Private Limited' }))).toBe(
      'ok',
    );
    expect(await attempt(entry('nlt_raw1', { hint: '9876543210' }))).toMatch(/display_hint/);
    expect(await attempt(entry('nlt_raw2', { hint: '+919876543210' }))).toMatch(/display_hint/);
    expect(await attempt(entry('nlt_raw3', { kind: 'PAN', hint: 'ABCDE1234F' }))).toMatch(/display_hint/);
    expect(await attempt(entry('nlt_raw4', { kind: 'PAN', hint: 'abcde1234f' }))).toMatch(/display_hint/);
    expect(await attempt(entry('nlt_k1', { key: `decode('abcd', 'hex')` }))).toMatch(/match_key/);
    expect(await attempt(entry('nlt_kind', { kind: 'AADHAAR' }))).toMatch(/kind/);
    expect(await attempt(entry('nlt_why', { reason: 'no' }))).toMatch(/reason/);
    expect(await attempt(entry('nlt_src', { source: 'WEB' }))).toMatch(/source/);
    expect(await attempt(entry('nlt_src2', { source: 'INDUSTRY_LIST' }))).toBe('ok');
    expect(await attempt(entry('bad id'))).toMatch(/negative_list_id_check|id/);
  });

  it('TEST-FRD-M136-06 one row per key (also while switched off), a switched-off entry says who, when and why, and nothing is ever deleted', async () => {
    await exec(entry('nlt_one', { key: KEY('aa') }));
    expect(await attempt(entry('nlt_dup', { key: KEY('aa') }))).toMatch(
      /negative_list_tenant_id_kind_match_key_key/,
    );
    // The same key under another kind or another tenant is a different entry.
    expect(
      await attempt(entry('nlt_other_kind', { key: KEY('aa'), kind: 'EMAIL', hint: 'a***@example.test' })),
    ).toBe('ok');
    expect(await attempt(entry('nlt_other_tenant', { key: KEY('aa'), tenantId: B }))).toBe('ok');
    const off = (set: string) => `update app.negative_list set ${set} where id = 'nlt_one'`;
    expect(await attempt(off(`active = false`))).toMatch(/negative_list_deactivation_complete/);
    expect(
      await attempt(
        off(
          `deactivated_at = now(), deactivated_by = '${user}', deactivated_reason = 'cleared by compliance'`,
        ),
      ),
    ).toMatch(/negative_list_deactivation_complete/);
    expect(
      await attempt(
        off(
          `active = false, deactivated_at = now(), deactivated_by = '${user}', deactivated_reason = 'cleared by compliance'`,
        ),
      ),
    ).toBe('ok');
    expect(
      await attempt(
        off(`active = false, deactivated_at = now(), deactivated_by = '${user}', deactivated_reason = 'x'`),
      ),
    ).toMatch(/deactivated_reason/);
    const before = (await exec(`select lock_version from app.negative_list where id = 'nlt_one'`)).rows[0]!;
    await exec(off(`reason = 'Known bad actor, confirmed'`));
    const after = (await exec(`select lock_version from app.negative_list where id = 'nlt_one'`)).rows[0]!;
    expect(Number(after.lock_version)).toBe(Number(before.lock_version) + 1);
    await expect(exec(`delete from app.negative_list where id = 'nlt_one'`)).rejects.toThrow();
  });

  it('TEST-FRD-M136-07 a check is accepted with its band, hits and hash; every rule that stops a vendor failure from reading as a pass, and the band from being lower than the worst, holds', async () => {
    expect(await attempt(check('frc_ok'))).toBe('ok');
    expect(
      await attempt(
        check('frc_hit', {
          band: 'HIGH',
          internal: 'HIGH',
          hits: '[{"code":"SAME_MOBILE","severity":"HIGH","reason":"The same mobile number is on 2 other applications in the last 30 days.","count":2}]',
          hold: true,
        }),
      ),
    ).toBe('ok');
    // A vendor that did not answer is never a pass, and status and vendor status say the same thing.
    expect(
      await attempt(check('frc_e1', { status: 'VENDOR_ERROR', vendorStatus: 'ERROR', band: 'LOW' })),
    ).toMatch(/fraud_check_error_is_not_a_pass/);
    expect(
      await attempt(check('frc_e2', { status: 'VENDOR_ERROR', vendorStatus: 'ERROR', band: 'MEDIUM' })),
    ).toBe('ok');
    expect(
      await attempt(check('frc_e3', { status: 'COMPLETE', vendorStatus: 'ERROR', band: 'MEDIUM' })),
    ).toMatch(/fraud_check_vendor_error_matches_status/);
    expect(
      await attempt(
        check('frc_e4', { status: 'VENDOR_ERROR', vendorStatus: 'NOT_CONFIGURED', band: 'MEDIUM' }),
      ),
    ).toMatch(/fraud_check_vendor_error_matches_status/);
    // The vendor's band exists only when the vendor answered.
    expect(await attempt(check('frc_v1', { vendorStatus: 'NO_CONSENT', vendorBand: 'LOW' }))).toMatch(
      /fraud_check_vendor_band_only_when_ok/,
    );
    expect(await attempt(check('frc_v2', { vendorStatus: 'OK', vendorBand: null }))).toMatch(
      /fraud_check_vendor_band_only_when_ok/,
    );
    expect(await attempt(check('frc_v3', { vendorStatus: 'OK', vendorBand: 'HIGH', band: 'HIGH' }))).toBe(
      'ok',
    );
    // The band is at least the worst of the internal band and the vendor's.
    expect(await attempt(check('frc_b1', { internal: 'HIGH', band: 'LOW' }))).toMatch(
      /fraud_check_band_is_the_worst/,
    );
    expect(
      await attempt(check('frc_b2', { vendorStatus: 'OK', vendorBand: 'HIGH', band: 'MEDIUM' })),
    ).toMatch(/fraud_check_band_is_the_worst/);
    // Only a HIGH check is held or overridden.
    expect(await attempt(check('frc_h1', { band: 'MEDIUM', internal: 'MEDIUM', hold: true }))).toMatch(
      /fraud_check_hold_only_high/,
    );
    expect(
      await attempt(
        check('frc_o1', {
          band: 'MEDIUM',
          internal: 'MEDIUM',
          override: { reason: 'relative, verified', by: user, at: '2026-12-01T10:00:00Z' },
        }),
      ),
    ).toMatch(/fraud_check_override_only_high/);
    // The rest of the shape.
    expect(await attempt(check('frc_s1', { signature: 'not-a-hash' }))).toMatch(/signature/);
    expect(await attempt(check('frc_s2', { hits: '{"a":1}' }))).toMatch(/hits/);
    expect(await attempt(check('frc_s3', { trigger: 'WEBHOOK' }))).toMatch(/trigger/);
    expect(await attempt(check('frc_s4', { band: 'SEVERE', internal: 'SEVERE' }))).toMatch(/band/);
    expect(await attempt(check('frc_s5', { applicationId: 'app_nope' }))).toMatch(
      /foreign key|fraud_check_tenant_id_application_id_fkey/,
    );
    expect(
      await attempt(check('frc_s6', { tenantId: B, applicationId: 'app_m136_1', customerId: 'cust_m136_b' })),
    ).toMatch(/foreign key|fkey/);
  });

  it('TEST-FRD-M136-08 a check is history: only the override can be written to it, once, with a reason of at least five characters; nothing is deleted', async () => {
    await exec(check('frc_hist', { band: 'HIGH', internal: 'HIGH', hold: true }));
    const change = (set: string) => `update app.fraud_check set ${set} where id = 'frc_hist'`;
    for (const set of [
      `band = 'LOW'`,
      `hits = '[{"code":"SAME_PAN","severity":"HIGH","reason":"x"}]'::jsonb`,
      `hold_applied = false`,
      `signature = '${'b'.repeat(64)}'`,
      `application_id = 'app_m136_2'`,
      `status = 'VENDOR_ERROR'`,
    ]) {
      expect(await attempt(change(set)), set).toMatch(/fraud_check is history|fraud_check_/);
    }
    expect(await attempt(change(`override_reason = 'ok'`))).toMatch(
      /fraud_check_override_complete|override_reason/,
    );
    expect(
      await attempt(change(`override_reason = 'relative, verified', overridden_by = '${user}'`)),
    ).toMatch(/fraud_check_override_complete/);
    expect(
      await attempt(
        change(`override_reason = 'relative, verified', overridden_by = '${user}', overridden_at = now()`),
      ),
    ).toBe('ok');
    const before = (await exec(`select lock_version from app.fraud_check where id = 'frc_hist'`)).rows[0]!;
    await exec(
      change(`override_reason = 'relative, verified', overridden_by = '${user}', overridden_at = now()`),
    );
    const after = (
      await exec(`select lock_version, overridden_by from app.fraud_check where id = 'frc_hist'`)
    ).rows[0]!;
    expect(Number(after.lock_version)).toBe(Number(before.lock_version) + 1);
    expect(after.overridden_by).toBe(user);
    // Overridden once: neither the reason nor the person nor the time can change, and it cannot be taken back.
    expect(await attempt(change(`override_reason = 'a different reason'`))).toMatch(/overridden once/);
    expect(await attempt(change(`overridden_by = '${env.A.userIds[1]}'`))).toMatch(/overridden once/);
    expect(
      await attempt(change(`override_reason = null, overridden_by = null, overridden_at = null`)),
    ).toMatch(/overridden once/);
    await expect(exec(`delete from app.fraud_check where id = 'frc_hist'`)).rejects.toThrow();
  });

  it('TEST-FRD-M136-09 as dsa_api: each tenant sees only its own rows, cannot delete, cannot write another tenant, and cannot rewrite a check', async () => {
    await exec(
      check('frc_b_own', { tenantId: B, applicationId: 'app_m136_b', customerId: 'cust_m136_b' }).replace(
        `'${user}', '${user}')`,
        `'${env.B.userIds[0]}', '${env.B.userIds[0]}')`,
      ),
    );
    await exec(entry('nlt_b_own', { tenantId: B, key: KEY('bb') }));
    const api = new pg.Client({ connectionString: env.apiDatabaseUrl });
    await api.connect();
    try {
      const asTenant = async (t: string, text: string) => {
        await api.query('begin');
        try {
          await api.query(`select set_config('app.tenant_id', $1, true)`, [t]);
          return await api.query(text);
        } finally {
          await api.query('rollback');
        }
      };
      const idsOf = async (t: string, table: string) =>
        (await asTenant(t, `select id from app.${table} order by id`)).rows.map((r) => r.id as string);
      expect(await idsOf(A, 'fraud_check')).toContain('frc_hist');
      expect(await idsOf(A, 'fraud_check')).not.toContain('frc_b_own');
      expect(await idsOf(B, 'fraud_check')).toEqual(['frc_b_own']);
      expect(await idsOf(B, 'negative_list')).toEqual(['nlt_b_own']);
      expect(await idsOf(A, 'negative_list')).not.toContain('nlt_b_own');
      for (const table of ['fraud_check', 'negative_list']) {
        await expect(asTenant(A, `delete from app.${table}`)).rejects.toThrow(/permission denied/);
      }
      await expect(asTenant(B, check('frc_foreign', { tenantId: A }))).rejects.toThrow(/row-level security/);
      await expect(asTenant(B, entry('nlt_foreign', { tenantId: A }))).rejects.toThrow(/row-level security/);
      await expect(
        asTenant(A, `update app.fraud_check set band = 'LOW' where id = 'frc_hist'`),
      ).rejects.toThrow(/fraud_check is history/);
      // The other tenant's row cannot be reached by an update either: it is invisible, so nothing changes.
      expect(
        (
          await asTenant(
            A,
            `update app.fraud_check set override_reason = 'abcde', overridden_by = 'x', overridden_at = now() where id = 'frc_b_own' returning id`,
          )
        ).rows,
      ).toEqual([]);
    } finally {
      await api.end();
    }
  });

  it('TEST-FRD-M136-10 the rollback is refused while either table holds a row, and then changes nothing', async () => {
    await expect(exec(sql(path.join(TOOLS, 'rollback.sql')))).rejects.toThrow(/rollback refused/);
    await exec('rollback').catch(() => undefined);
    expect(
      (await exec(`select to_regclass('app.fraud_check') as t, to_regclass('app.negative_list') as n`))
        .rows[0],
    ).not.toEqual({ t: null, n: null });
    expect(failures(await verify())).toEqual([]);
    expect(await holds('ROLE-ORG-OWNER', 'fraud.override')).toBe(1);
  });
});
