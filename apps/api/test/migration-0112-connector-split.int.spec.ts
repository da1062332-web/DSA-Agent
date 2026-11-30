// TEST-CON-M112: rehearsal for migration 0112 (connector parent and split, task P2-03). The database is built from the migrations before
// 0112; then the verify script FAILs, 0112 is applied (and re-applied: it is idempotent), the verify script passes, the database refuses
// a cycle, a cross-tenant parent and a payable past 100%, and the rollback script refuses while the new data is in use and restores the
// pre-0112 state once it is not. Synthetic data only.
import crypto from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M112 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000112_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';

const exec = async (text: string, values?: unknown[]) => {
  const result = await env.admin.query(text, values);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(BATCH, '112.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL');
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

async function connector(id: string, tenant: IsolationEnv['A'], n: number, extra = '', value = 'null') {
  await exec(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by${extra})
     values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Person', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, 'ACTIVE', 'iso', 'iso'${
       extra ? `, ${value}` : ''
     })`,
    [
      id,
      tenant.tenantId,
      `Rehearsal ${id}`,
      `+9198765007${String(n).padStart(2, '0')}`,
      h(`m${id}`),
      `${id}@m112.example.com`,
      h(`e${id}`),
      Buffer.from('synthetic'),
      h(`p${id}`),
      tenant.branchId,
      tenant.userIds[0],
    ],
  );
}

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0112-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000112')) {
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

describe('TEST-CON-M112 migration 0112 rehearsal', () => {
  it('TEST-CON-M112-01 before the apply every structure row FAILs; the two rows that hold either way pass', async () => {
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length - 2);
  });

  it('TEST-CON-M112-02 applying 0112 leaves every verify row PASS, and a second run changes nothing', async () => {
    await connector('con_m112_pre', env.A, 1); // a connector and a payable that exist before the apply keep working
    // The fixture payable has no calculation behind it, so foreign keys are switched off for this one insert (superuser seed).
    await exec('set session_replication_role = replica');
    await exec(
      `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, created_by, updated_by)
       values ('cpay_m112_pre', $1, 'ccal_m112_pre', 'con_m112_pre', 0.7, 7000.00, 'ELIGIBLE', 'iso', 'iso')`,
      [env.A.tenantId],
    );
    await exec('set session_replication_role = origin');
    await exec(sql(path.join(MIGRATIONS, M112)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);
    await exec(sql(path.join(MIGRATIONS, M112)));
    const again = await verify();
    expect(failures(again), JSON.stringify(failures(again))).toEqual([]);
    // The payable made before the apply reads as a direct share at level 0.
    const old = await exec(
      `select split_level, split_kind from app.commission_payable where id = 'cpay_m112_pre'`,
    );
    expect(old.rows[0]).toEqual({ split_level: 0, split_kind: 'DIRECT' });
  });

  it('TEST-CON-M112-03 the database refuses a cycle, a self parent, a cross-tenant parent and bad rates', async () => {
    await connector('con_m112_top', env.A, 2);
    await connector(
      'con_m112_sub',
      env.A,
      3,
      ', parent_connector_id, split_share_rate, parent_override_rate',
      `'con_m112_top', 0.6, 0.1`,
    );
    await connector('con_m112_b', env.B, 4);
    const fail = (text: string) =>
      exec(text).then(
        () => 'ok',
        (e: Error) => e.message,
      );
    expect(
      await fail(`update app.connector set parent_connector_id = 'con_m112_sub' where id = 'con_m112_top'`),
    ).toMatch(/own ancestor/);
    expect(await fail(`update app.connector set parent_connector_id = id where id = 'con_m112_top'`)).toMatch(
      /own ancestor|connector_not_own_parent/,
    );
    expect(
      await fail(`update app.connector set parent_connector_id = 'con_m112_b' where id = 'con_m112_top'`),
    ).toMatch(/connector_parent_fk/);
    expect(await fail(`update app.connector set split_share_rate = 0.95 where id = 'con_m112_sub'`)).toMatch(
      /connector_share_plus_override_max/,
    );
    expect(
      await fail(`update app.connector set parent_override_rate = 0.1 where id = 'con_m112_top'`),
    ).toMatch(/connector_override_needs_parent/);
  });

  it('TEST-CON-M112-04 the database refuses payables that add up to more than 100% of one calculation', async () => {
    const a = env.A;
    await exec(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ('lnd_m112', $1, 'Rehearsal Lender', 'NBFC', $2, $2)`,
      [a.tenantId, a.userIds[0]],
    );
    await exec(
      `insert into app.commission_calculation (id, tenant_id, lender_id, tranche_id, event_date, basis_amount, rate, gross_amount, created_by, updated_by)
       values ('ccal_m112', $1, 'lnd_m112', 'trn_m112', '2026-11-30', 1000000.00, 0.01, 10000.00, 'iso', 'iso')`,
      [a.tenantId],
    );
    const payable = (id: string, connectorId: string, rate: number, level: number) =>
      exec(
        `insert into app.commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, state, source_connector_id, split_level,
                                             split_kind, created_by, updated_by)
         values ($1, $2, 'ccal_m112', $3, $4, $5, 'ELIGIBLE', 'con_m112_sub', $6, $7, 'iso', 'iso')`,
        [
          id,
          a.tenantId,
          connectorId,
          rate,
          (rate * 10000).toFixed(2),
          level,
          level === 0 ? 'DIRECT' : 'OVERRIDE',
        ],
      );
    await payable('cpay_m112_1', 'con_m112_sub', 0.6, 0);
    await payable('cpay_m112_2', 'con_m112_top', 0.1, 1);
    await expect(payable('cpay_m112_3', 'con_m112_pre', 0.35, 0)).rejects.toThrow(/exceed 100%/);
    await payable('cpay_m112_4', 'con_m112_pre', 0.3, 0); // exactly what is left
    // Level and kind must agree, and the level is capped at 5.
    await payable('cpay_m112_5', 'con_m112_pre', 0, 1);
    await expect(
      exec(`update app.commission_payable set split_kind = 'DIRECT' where id = 'cpay_m112_5'`),
    ).rejects.toThrow(/commission_payable_split_kind_level/);
    await expect(
      exec(
        `update app.commission_payable set split_level = 6, split_kind = 'OVERRIDE' where id = 'cpay_m112_5'`,
      ),
    ).rejects.toThrow(/commission_payable_split_level_check/);
  });

  it('TEST-CON-M112-05 the rollback refuses while a split is in use, and restores the pre-0112 state once none is', async () => {
    await expect(exec(sql(path.join(BATCH, '112.rollback.sql')))).rejects.toThrow(/Rollback 0112 refused/);
    await exec(`rollback`).catch(() => undefined);
    await exec(`delete from app.commission_payable where split_level > 0 or id like 'cpay_m112_%'`);
    await exec(
      `update app.connector set parent_connector_id = null, split_share_rate = null, parent_override_rate = null`,
    );
    await exec(sql(path.join(BATCH, '112.rollback.sql')));
    const left = await exec(
      `select count(*)::int as n from information_schema.columns where table_schema = 'app' and table_name = 'connector' and column_name = 'parent_connector_id'`,
    );
    expect(left.rows[0]!.n).toBe(0);
    expect(failures(await verify()).length).toBeGreaterThan(0);
  });
});
