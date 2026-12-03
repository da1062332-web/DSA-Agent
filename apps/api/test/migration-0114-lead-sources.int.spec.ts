// TEST-LSC-M114: rehearsal for migration 0114 (lead-capture connectors and lead scoring, task P4-02). The database is built from the
// migrations before 0114 (the two isolation tenants already exist); then the verify script FAILs, 0114 is applied (and re-applied: it
// is idempotent), the verify script passes, the database refuses what it must, a rescore alone keeps the lead's version, and the
// rollback script refuses while data depends on 0114 and restores the pre-0114 state once none does. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M114 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000114_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');
const CONNECTOR = 'lsc_01JP402M114C0NNECT0R00000A';
const SEALED = 'c2VhbGVkLXN5bnRoZXRpYy1zZWNyZXQtZm9yLXJlaGVhcnNhbC1vbmx5LTAx';

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';

const exec = async (text: string, values?: unknown[]) => {
  const result = await env.admin.query(text, values);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(BATCH, '114.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL');
const version = async () =>
  Number((await exec(`select lock_version from app.lead where id = 'lead_m114'`)).rows[0]!.lock_version);
// lead.source cannot change once set (lead_attribution_guard), so the source CHECK is exercised with a new lead.
const insertFacebookLead = (id: string) =>
  exec(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Ad Lead', '+919876500214', decode('0214', 'hex'), 'PL', 'FACEBOOK', $4, 'iso', 'iso')`,
    [id, env.A.tenantId, env.A.branchId, env.A.userIds[0]],
  );
const refuses = async (text: string, values: unknown[] = []) => {
  await exec('savepoint s');
  await expect(exec(text, values)).rejects.toThrow();
  await exec('rollback to savepoint s');
};

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0114-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000114')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  await exec(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ('lead_m114', $1, $2, 'Synthetic Lead', '+919876500114', decode('0114', 'hex'), 'PL', 'WEBSITE', $3, 'iso', 'iso')`,
    [env.A.tenantId, env.A.branchId, env.A.userIds[0]],
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-LSC-M114 migration 0114 rehearsal', () => {
  it('TEST-LSC-M114-01 before the apply every verify row FAILs, and FACEBOOK is not a lead source', async () => {
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length);
    await exec('begin');
    await exec('savepoint s');
    await expect(insertFacebookLead('lead_m114_fb0')).rejects.toThrow(/lead_source_check/);
    await exec('rollback');
  });

  it('TEST-LSC-M114-02 applying 0114 passes every verify row; a second run changes nothing; the existing lead is untouched', async () => {
    const before = await version();
    await exec(sql(path.join(MIGRATIONS, M114)));
    expect(failures(await verify()), JSON.stringify(await verify())).toEqual([]);
    await exec(sql(path.join(MIGRATIONS, M114)));
    expect(failures(await verify())).toEqual([]);
    const lead = (
      await exec(`select score, score_reasons, lock_version from app.lead where id = 'lead_m114'`)
    ).rows[0];
    expect(lead).toEqual({ score: null, score_reasons: null, lock_version: before });
  });

  it('TEST-LSC-M114-03 the database refuses a bad provider, a plain secret, a CREATED event without a lead, an edited event, a bad score', async () => {
    await exec(
      `insert into app.lead_source_connector (id, tenant_id, name, provider, secret_sealed, secret_hint, branch_id, notice_version,
                                              created_by, updated_by)
       values ($1, $2, 'Facebook Pune PL', 'FACEBOOK', $3, 'ab01', $4, 'FB-1', 'iso', 'iso')`,
      [CONNECTOR, env.A.tenantId, SEALED, env.A.branchId],
    );
    await exec('begin');
    await refuses(
      `insert into app.lead_source_connector (id, tenant_id, name, provider, secret_sealed, secret_hint, branch_id, notice_version,
                                              created_by, updated_by)
       values ('lsc_01JP402M114C0NNECT0R00000B', $1, 'Twitter', 'TWITTER', $2, 'ab01', $3, 'X-1', 'iso', 'iso')`,
      [env.A.tenantId, SEALED, env.A.branchId],
    );
    await refuses(
      `insert into app.lead_source_connector (id, tenant_id, name, provider, secret_sealed, secret_hint, branch_id, notice_version,
                                              created_by, updated_by)
       values ('lsc_01JP402M114C0NNECT0R00000C', $1, 'Plain', 'JUSTDIAL', 'my secret', 'cret', $2, 'X-1', 'iso', 'iso')`,
      [env.A.tenantId, env.A.branchId],
    );
    await refuses(
      `insert into app.lead_source_connector (id, tenant_id, name, provider, secret_sealed, secret_hint, branch_id, notice_version,
                                              created_by, updated_by)
       values ('lsc_01JP402M114C0NNECT0R00000D', $1, 'Other branch', 'JUSTDIAL', $2, 'ab01', $3, 'X-1', 'iso', 'iso')`,
      [env.A.tenantId, SEALED, env.B.branchId],
    );
    await refuses(
      `insert into app.lead_source_event (id, tenant_id, connector_id, provider_event_id, status)
       values ('lse_01JP402M114EVENT0000000000', $1, $2, 'e1', 'CREATED')`,
      [env.A.tenantId, CONNECTOR],
    );
    await exec(
      `insert into app.lead_source_event (id, tenant_id, connector_id, provider_event_id, status, errors)
       values ('lse_01JP402M114EVENT0000000001', $1, $2, 'e2', 'REJECTED', '[{"field":"mobile","issue":"REQUIRED"}]')`,
      [env.A.tenantId, CONNECTOR],
    );
    await refuses(
      `insert into app.lead_source_event (id, tenant_id, connector_id, provider_event_id, status)
       values ('lse_01JP402M114EVENT0000000002', $1, $2, 'e2', 'REJECTED')`,
      [env.A.tenantId, CONNECTOR],
    );
    await refuses(`update app.lead_source_event set status = 'REJECTED' where provider_event_id = 'e2'`);
    await refuses(`update app.lead set score = 101, score_reasons = '[]' where id = 'lead_m114'`);
    await refuses(`update app.lead set score = 50 where id = 'lead_m114'`);
    await insertFacebookLead('lead_m114_fb1');
    await exec('rollback');
  });

  it('TEST-LSC-M114-04 a change to the score alone keeps the version; any other change, a no-op too, bumps it', async () => {
    const v0 = await version();
    await exec(`update app.lead set score = 40, score_reasons = '[{"code":"SOURCE","points":16,"label":"Source: Website"}]',
                                   score_updated_at = now() where id = 'lead_m114'`);
    expect(await version()).toBe(v0);
    await exec(`update app.lead set pincode = '411001' where id = 'lead_m114'`);
    expect(await version()).toBe(v0 + 1);
    await exec(`update app.lead set pincode = pincode where id = 'lead_m114'`);
    expect(await version()).toBe(v0 + 2);
  });

  it('TEST-LSC-M114-05 the resolver answers an active connector only, with its tenant and sealed secret', async () => {
    const one = (await exec(`select * from app.resolve_lead_source_connector($1)`, [CONNECTOR])).rows;
    expect(one).toEqual([
      {
        tenant_id: env.A.tenantId,
        connector_id: CONNECTOR,
        provider: 'FACEBOOK',
        branch_id: env.A.branchId,
        secret_sealed: SEALED,
      },
    ]);
    await exec(`update app.lead_source_connector set active = false where id = $1`, [CONNECTOR]);
    expect((await exec(`select * from app.resolve_lead_source_connector($1)`, [CONNECTOR])).rows).toEqual([]);
  });

  it('TEST-LSC-M114-06 the rollback refuses while a connector or event exists; with none it restores the pre-0114 state', async () => {
    await expect(exec(sql(path.join(BATCH, '114.rollback.sql')))).rejects.toThrow(/Rollback 0114 refused/);
    await exec('rollback').catch(() => undefined);
    expect(failures(await verify())).toEqual([]);
    // Synthetic rehearsal data only: the superuser clears it (the API role may not delete).
    await exec(`alter table app.lead_source_event disable trigger lead_source_event_append_only`);
    await exec(`delete from app.lead_source_event`);
    await exec(`delete from app.lead_source_connector`);
    await exec(sql(path.join(BATCH, '114.rollback.sql')));
    const rows = await verify();
    expect(failures(rows)).toHaveLength(rows.length);
    const trigger = (
      await exec(`select p.proname from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                   where t.tgrelid = 'app.lead'::regclass and t.tgname = 'lead_touch'`)
    ).rows;
    expect(trigger).toEqual([{ proname: 'touch_row' }]);
    const v = await version();
    await exec(`update app.lead set pincode = '411002' where id = 'lead_m114'`);
    expect(await version()).toBe(v + 1);
    await expect(insertFacebookLead('lead_m114_fb2')).rejects.toThrow(/lead_source_check/);
  });
});
