// TEST-LAC-M137: rehearsal for migration 0137 (the lender API connection, task P4-11).
// The database is built from the migrations before 0137; then the verify script FAILs, 0137 is applied (a second run changes nothing), the verify
// script passes, the new rules are exercised (as the superuser and as dsa_api under row-level security), and the rollback script removes the table
// while no connection is active and refuses while one is. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const TOOLS = path.join(ROOT, 'tools/sql/0137');
const M137 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000137_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check_name: string; result: string };
let env: IsolationEnv;
let tmp = '';
let tenant = '';
let user = '';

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

let counter = 0;
const connection = (
  id: string,
  lenderId: string,
  over: {
    tenantId?: string;
    environment?: string;
    provider?: string;
    ref?: string;
    config?: string;
    map?: string;
    path?: string;
    active?: boolean;
  } = {},
) => {
  counter += 1;
  return `insert into app.lender_api_connection (id, tenant_id, lender_id, provider, environment, credentials_ref, config, status_map, webhook_path_id, active, created_by, updated_by)
          values ('${id}', '${over.tenantId ?? tenant}', '${lenderId}', '${over.provider ?? 'LENDER_REST'}', '${over.environment ?? 'SANDBOX'}',
                  '${over.ref ?? `vault://tenants/${over.tenantId ?? tenant}/${(over.environment ?? 'SANDBOX').toLowerCase()}/lender/credentials`}', '${over.config ?? '{"apiEndpoint":"https://api.lender.example.test"}'}'::jsonb,
                  '${over.map ?? '{"Approved":"SANCTIONED","In Process":"UNDER_PROCESSING"}'}'::jsonb,
                  '${over.path ?? `lw_${String(counter).padStart(2, '0')}abcdefghijklmnopqrstuvwxyz`}', ${over.active ?? false}, '${user}', '${user}')`;
};
const lender = (id: string, tenantId: string, name: string) =>
  `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ('${id}', '${tenantId}', '${name}', 'BANK', '${user}', '${user}')`;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0137-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000137')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  tenant = env.A.tenantId;
  user = env.A.userIds[0];
  await exec(lender('lnd_m137_a', tenant, 'Lender A M137'));
  await exec(lender('lnd_m137_a2', tenant, 'Lender A2 M137'));
  await exec(lender('lnd_m137_b', env.B.tenantId, 'Lender B M137'));
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-LAC-M137 migration 0137 rehearsal', () => {
  it('TEST-LAC-M137-01 before the apply: the table and the entry function are absent, and the verify script FAILs', async () => {
    expect((await exec(`select to_regclass('app.lender_api_connection') as t`)).rows[0]!.t).toBeNull();
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(8);
  });

  it('TEST-LAC-M137-02 applying 0137 leaves every verify row PASS, and a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M137)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);
    const defs = async () =>
      (
        await exec(
          `select p.proname, pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'app' and p.proname in ('lender_api_status_map_ok', 'resolve_lender_api_entry') order by p.proname`,
        )
      ).rows;
    const before = await defs();
    await exec(sql(path.join(MIGRATIONS, M137)));
    expect(await defs()).toEqual(before);
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-LAC-M137-03 a connection is accepted with a vault reference, an https config and a status map, and each rule refuses what it should', async () => {
    expect(await attempt(connection('lac_ok', 'lnd_m137_a'))).toBe('ok');
    // The status map: only statuses a lender may report, only plain words as keys.
    expect(await attempt(connection('lac_m1', 'lnd_m137_a', { map: '{"Draft":"DRAFT"}' }))).toMatch(
      /lender_api_status_map_ok|status_map/,
    );
    expect(await attempt(connection('lac_m2', 'lnd_m137_a', { map: '{"Ready":"PACKAGE_READY"}' }))).toMatch(
      /status_map/,
    );
    expect(
      await attempt(connection('lac_m3', 'lnd_m137_a', { map: '{"1234 5678 9012":"SANCTIONED"}' })),
    ).toMatch(/status_map/);
    expect(
      await attempt(connection('lac_m3b', 'lnd_m137_a', { map: '{"ABCDE1234F":"SANCTIONED"}' })),
    ).toMatch(/status_map/);
    expect(
      await attempt(connection('lac_m3c', 'lnd_m137_a', { map: '{"1234567890":"SANCTIONED"}' })),
    ).toMatch(/status_map/);
    // A short code is fine: lenders do use "101" and "A2".
    expect(
      await attempt(connection('lac_m3d', 'lnd_m137_a', { map: '{"101":"SANCTIONED","A2":"REJECTED"}' })),
    ).toBe('ok');
    expect(await attempt(connection('lac_m4', 'lnd_m137_a', { map: '{"Approved":5}' }))).toMatch(
      /status_map/,
    );
    expect(await attempt(connection('lac_m5', 'lnd_m137_a', { map: '[]' }))).toMatch(/status_map/);
    // The config holds no secret, whatever the key is called.
    for (const key of ['apiKey', 'password', 'clientSecret', 'accessToken', 'bearer', 'privateKey']) {
      expect(await attempt(connection('lac_c1', 'lnd_m137_a', { config: `{"${key}":"x"}` })), key).toMatch(
        /config/,
      );
    }
    expect(await attempt(connection('lac_c2', 'lnd_m137_a', { config: '[]' }))).toMatch(/config/);
    // The credentials are a vault reference.
    expect(await attempt(connection('lac_r1', 'lnd_m137_a', { ref: 'sk_live_plaintext' }))).toMatch(
      /credentials_ref|credentials_own_tenant/,
    );
    expect(await attempt(connection('lac_r2', 'lnd_m137_a', { ref: 'vault://x' }))).toMatch(
      /credentials_ref|credentials_own_tenant/,
    );
    // One tenant's credentials are never used for another, nor a sandbox reference for a production connection.
    expect(
      await attempt(
        connection('lac_r3', 'lnd_m137_a', {
          ref: `vault://tenants/${env.B.tenantId}/sandbox/lender/credentials`,
        }),
      ),
    ).toMatch(/lender_api_connection_credentials_own_tenant/);
    expect(
      await attempt(
        connection('lac_r4', 'lnd_m137_a', {
          environment: 'PRODUCTION',
          ref: `vault://tenants/${tenant}/sandbox/lender/credentials`,
        }),
      ),
    ).toMatch(/lender_api_connection_credentials_own_tenant/);
    expect(
      await attempt(
        connection('lac_r5', 'lnd_m137_a', { ref: `vault://tenants/${tenant}x/sandbox/lender/credentials` }),
      ),
    ).toMatch(/lender_api_connection_credentials_own_tenant/);
    // Provider, environment and the path.
    expect(await attempt(connection('lac_p1', 'lnd_m137_a', { provider: 'lender rest' }))).toMatch(
      /provider/,
    );
    expect(await attempt(connection('lac_e1', 'lnd_m137_a', { environment: 'STAGING' }))).toMatch(
      /environment|credentials_/,
    );
    expect(await attempt(connection('lac_w1', 'lnd_m137_a', { path: 'guessable' }))).toMatch(
      /webhook_path_id/,
    );
  });

  it('TEST-LAC-M137-04 a connection is switched on only with a status map; one per lender and environment; the lender must exist in the same tenant', async () => {
    expect(await attempt(connection('lac_a1', 'lnd_m137_a2', { map: '{}', active: true }))).toMatch(
      /lender_api_connection_active_has_map/,
    );
    expect(await attempt(connection('lac_a2', 'lnd_m137_a2', { map: '{}', active: false }))).toBe('ok');
    await exec(connection('lac_one', 'lnd_m137_a2', { path: 'lw_99abcdefghijklmnopqrstuvwxyz' }));
    expect(await attempt(connection('lac_dup', 'lnd_m137_a2'))).toMatch(
      /lender_api_connection_tenant_id_lender_id_environment_key/,
    );
    // The other environment of the same lender is a separate connection.
    expect(await attempt(connection('lac_prod', 'lnd_m137_a2', { environment: 'PRODUCTION' }))).toBe('ok');
    // A webhook path belongs to one connection.
    expect(
      await attempt(connection('lac_samepath', 'lnd_m137_a', { path: 'lw_99abcdefghijklmnopqrstuvwxyz' })),
    ).toMatch(/webhook_path_id/);
    // A lender of another tenant is not a lender of this one.
    expect(await attempt(connection('lac_fk', 'lnd_m137_b'))).toMatch(
      /foreign key|lender_api_connection_tenant_id_lender_id_fkey/,
    );
  });

  it('TEST-LAC-M137-05 a connection is touched on update and never deleted, even by the superuser', async () => {
    await exec(
      connection('lac_touch', 'lnd_m137_a', {
        environment: 'PRODUCTION',
        path: 'lw_88abcdefghijklmnopqrstuvwxyz',
      }),
    );
    const before = (
      await exec(`select lock_version, updated_at from app.lender_api_connection where id = 'lac_touch'`)
    ).rows[0]!;
    await exec(`update app.lender_api_connection set last_sync_outcome = 'TEST_OK' where id = 'lac_touch'`);
    const after = (
      await exec(`select lock_version, updated_at from app.lender_api_connection where id = 'lac_touch'`)
    ).rows[0]!;
    expect(Number(after.lock_version)).toBeGreaterThan(Number(before.lock_version));
    expect(new Date(after.updated_at as string).getTime()).toBeGreaterThanOrEqual(
      new Date(before.updated_at as string).getTime(),
    );
    await expect(exec(`delete from app.lender_api_connection where id = 'lac_touch'`)).rejects.toThrow();
    expect(
      await attempt(
        `update app.lender_api_connection set last_sync_outcome = 'MADE_UP' where id = 'lac_touch'`,
      ),
    ).toMatch(/last_sync_outcome/);
  });

  it('TEST-LAC-M137-06 the webhook entry resolves an ACTIVE connection to its tenant and lender and nothing else, and an inactive or unknown path to nothing', async () => {
    await exec(
      connection('lac_live', 'lnd_m137_a', { path: 'lw_77abcdefghijklmnopqrstuvwxyz', active: true }),
    );
    const found = (
      await exec(`select * from app.resolve_lender_api_entry('lw_77abcdefghijklmnopqrstuvwxyz')`)
    ).rows;
    expect(found).toHaveLength(1);
    expect(Object.keys(found[0]!).sort()).toEqual([
      'connection_id',
      'environment',
      'lender_id',
      'provider',
      'tenant_id',
    ]);
    expect(found[0]!.tenant_id).toBe(tenant);
    expect(
      (await exec(`select * from app.resolve_lender_api_entry('lw_88abcdefghijklmnopqrstuvwxyz')`)).rows,
    ).toEqual([]);
    expect((await exec(`select * from app.resolve_lender_api_entry('lw_nope')`)).rows).toEqual([]);
  });

  it('TEST-LAC-M137-07 as dsa_api: each tenant sees only its own connections, cannot delete or write another tenant, and can call the entry function', async () => {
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
      expect(
        (await asTenant(tenant, `select id from app.lender_api_connection`)).rows.length,
      ).toBeGreaterThan(0);
      expect((await asTenant(env.B.tenantId, `select id from app.lender_api_connection`)).rows).toEqual([]);
      await expect(asTenant(tenant, `delete from app.lender_api_connection`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        asTenant(env.B.tenantId, connection('lac_foreign', 'lnd_m137_b', { tenantId: tenant })),
      ).rejects.toThrow(/row-level security/);
      // The entry function answers without a tenant: that is its job, and it reveals no secret.
      const entry = await api.query(
        `select * from app.resolve_lender_api_entry('lw_77abcdefghijklmnopqrstuvwxyz')`,
      );
      expect(entry.rows).toHaveLength(1);
    } finally {
      await api.end();
    }
  });

  it('TEST-LAC-M137-08 the rollback is refused while a connection is active and then changes nothing; once every connection is off it removes the table, and the verify script FAILs again', async () => {
    await expect(exec(sql(path.join(TOOLS, 'rollback.sql')))).rejects.toThrow(/rollback refused/);
    await exec('rollback').catch(() => undefined);
    expect((await exec(`select to_regclass('app.lender_api_connection') as t`)).rows[0]!.t).not.toBeNull();
    await exec(`update app.lender_api_connection set active = false where active`);
    await exec(sql(path.join(TOOLS, 'rollback.sql')));
    expect((await exec(`select to_regclass('app.lender_api_connection') as t`)).rows[0]!.t).toBeNull();
    expect(
      (
        await exec(
          `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname in ('resolve_lender_api_entry', 'lender_api_status_map_ok')`,
        )
      ).rows[0]!.n,
    ).toBe(0);
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(8);
    // The apply runs again on the rolled-back database.
    await exec(sql(path.join(MIGRATIONS, M137)));
    expect(failures(await verify())).toEqual([]);
  });
});
