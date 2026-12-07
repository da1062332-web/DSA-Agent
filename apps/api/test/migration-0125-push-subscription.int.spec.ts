// P3-02 TEST-M125: rehearsal for migration 0125 (push subscriptions) on a throwaway Postgres (Testcontainers). Owner: Dipanshu.
// Applies every migration before 0125, checks the verify script fails, applies 0125, checks it passes, re-applies (idempotent),
// proves row-level security and the constraints, then rolls back and re-applies.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M125 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000125_'))!;
const read = (p: string) => readFileSync(p, 'utf8');

type Row = { check: string; result: string; detail: string };
let env: IsolationEnv;
let tmp = '';
let A = '';
let B = '';
let userA = '';
let userB = '';

const exec = async (text: string) => {
  const result = await env.admin.query(text);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(read(path.join(BATCH, '125.verify.sql')))).rows as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check);
const apply = () => exec(read(path.join(MIGRATIONS, M125)));
const KEY = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
const sub = (t: string, u: string, id: string, endpoint = `https://push.example.test/${id}`) => `
  INSERT INTO app.push_subscription (id, tenant_id, user_id, endpoint, p256dh, auth)
  VALUES ('${id}', '${t}', '${u}', '${endpoint}', '${KEY}', 'tBHItJI5svbpez7KI4CCXg')`;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0125-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000125')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  A = env.A.tenantId;
  B = env.B.tenantId;
  const users = await exec(
    `SELECT tenant_id, min(id) AS id FROM app.app_user WHERE tenant_id IN ('${A}', '${B}') GROUP BY tenant_id`,
  );
  userA = String(users.rows.find((r) => r.tenant_id === A)!.id);
  userB = String(users.rows.find((r) => r.tenant_id === B)!.id);
}, 240_000);

afterAll(async () => {
  await env?.stop();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('P3-02 TEST-M125 migration 0125 push subscriptions', () => {
  it('TEST-M125-01 the verify script fails before the apply', async () => {
    expect(failures(await verify())).toContain('push_subscription exists');
  });

  it('TEST-M125-02 applies, its verify passes, and applying again changes nothing', async () => {
    await apply();
    expect(failures(await verify())).toEqual([]);
    await apply();
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-M125-03 one row per endpoint; https only; one delivery per event and subscription', async () => {
    await exec(sub(A, userA, 'psb_m125_a') + ';' + sub(B, userB, 'psb_m125_b'));
    await expect(exec(sub(A, userA, 'psb_m125_dup', 'https://push.example.test/psb_m125_a'))).rejects.toThrow(
      /unique|duplicate/i,
    );
    await expect(exec(sub(A, userA, 'psb_m125_http', 'http://push.example.test/x'))).rejects.toThrow(
      /check/i,
    );
    await expect(exec(sub(A, 'usr_not_there', 'psb_m125_fk'))).rejects.toThrow(/foreign key/i);
    const delivery = (id: string) =>
      `INSERT INTO app.push_delivery (id, tenant_id, event_id, subscription_id, user_id) VALUES ('${id}', '${A}', 'evt_1', 'psb_m125_a', '${userA}')`;
    await exec(delivery('pdl_m125_1'));
    await expect(exec(delivery('pdl_m125_2'))).rejects.toThrow(/unique|duplicate/i);
    await expect(
      exec(`UPDATE app.push_delivery SET status = 'MAYBE' WHERE id = 'pdl_m125_1'`),
    ).rejects.toThrow(/check/i);
  });

  it('TEST-M125-04 row-level security: the API role sees only its own tenant, and may not delete a delivery', async () => {
    const api = new pg.Client({ connectionString: env.apiDatabaseUrl });
    await api.connect();
    try {
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [A]);
      const seen = await api.query(`SELECT id FROM app.push_subscription`);
      expect(seen.rows.map((r) => r.id)).toEqual(['psb_m125_a']);
      await expect(api.query(`DELETE FROM app.push_delivery`)).rejects.toThrow(/permission denied/);
      await api.query('ROLLBACK');
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [B]);
      expect((await api.query(`DELETE FROM app.push_subscription WHERE id = 'psb_m125_a'`)).rowCount).toBe(0);
      await api.query('ROLLBACK');
      await api.query('BEGIN');
      expect((await api.query(`SELECT id FROM app.push_subscription`)).rows).toEqual([]);
      await api.query('ROLLBACK');
    } finally {
      await api.end();
    }
  });

  it('TEST-M125-05 the rollback removes both tables, and the migration applies again afterwards', async () => {
    await exec(read(path.join(BATCH, '125.rollback.sql')));
    expect(failures(await verify())).toEqual(
      expect.arrayContaining(['push_subscription exists', 'push_delivery exists']),
    );
    await apply();
    expect(failures(await verify())).toEqual([]);
  });
});
