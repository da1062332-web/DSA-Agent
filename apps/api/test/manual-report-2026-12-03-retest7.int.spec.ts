// Re-test 7 of the manual test report (2026-12-03), on real Postgres with every migration (the isolation harness). Synthetic data only.
//   DEF-22 (MSG-03, MSG-04): migration 0161 grants message.send to the sending roles of every tenant.
//   DEF-23 (AUTH-03): migration 0162 lets the API ask whether a token's Supabase session still exists, and the API refuses a signed-out one.
// A plain Postgres container has no auth schema, so the cases that need auth.sessions create a stand-in with the three columns the function
// reads (id, user_id, not_after), as Supabase Auth has them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ErrorEnvelope } from '@dsa/contracts';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createSessionChecker } from '../src/http/session-check';
import { supabaseAuth } from '../src/http/supabase-auth';
import { createTestApp, testPrincipal } from './support/fake-auth';

const ROOT = path.resolve(__dirname, '../../..');
let env: IsolationEnv;
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

const USER = '6f1c2b8e-1d2a-4c55-9a77-0d6b1e2f3a4b';
const OTHER_USER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OPEN = '0b7d4c1e-5a3f-4e2b-9c8d-7f6e5d4c3b2a';
const TIMED_OUT = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
const SIGNED_OUT = '3d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a';

async function verifyRows(n: string) {
  const res = await q(readFileSync(path.join(ROOT, `tools/sql/${n}/verify.sql`), 'utf8'));
  return (Array.isArray(res) ? res[res.length - 1] : res).rows as Array<{
    check_name: string;
    result: string;
  }>;
}

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('re-test 7 2026-12-03: migration 0161, message.send (DEF-22)', () => {
  it('TEST-MTR7-M161-01 tools/sql/0161/verify.sql passes on a database with every migration', async () => {
    const rows = await verifyRows('0161');
    expect(rows.length).toBe(2);
    for (const r of rows) expect(r.result, r.check_name).toBe('PASS');
  });

  it('TEST-MTR7-M161-02 a role created before 0161 without message.send gets it from the migration, and a second run changes nothing', async () => {
    const role = 'role_mtr7_rm';
    await q(
      `insert into app.role (id, tenant_id, code, name, created_by) values ($1, $2, 'ROLE-RM', 'RM (mtr7)', 'mtr7')
       on conflict do nothing`,
      [role, env.B.tenantId],
    );
    await q(`delete from app.role_permission where tenant_id = $1 and permission_code = 'message.send'`, [
      env.B.tenantId,
    ]);
    expect((await verifyRows('0161')).find((r) => r.check_name.startsWith('grants'))!.result).toBe('FAIL');

    const sqlText = readFileSync(
      path.join(ROOT, 'supabase/migrations/20261001000161_message_send_grants.sql'),
      'utf8',
    );
    await q(sqlText);
    await q(sqlText);
    const held = await q(
      `select count(*)::int as n from app.role_permission p join app.role r on r.id = p.role_id and r.tenant_id = p.tenant_id
        where p.tenant_id = $1 and r.code = 'ROLE-RM' and p.permission_code = 'message.send'`,
      [env.B.tenantId],
    );
    expect(held.rows[0].n).toBeGreaterThanOrEqual(1);
    for (const r of await verifyRows('0161')) expect(r.result, r.check_name).toBe('PASS');
  });
});

describe('re-test 7 2026-12-03: migration 0162 and the signed-out session check (AUTH-03, DEF-23)', () => {
  it('TEST-MTR7-M162-01 tools/sql/0162/verify.sql passes on a database with every migration', async () => {
    const rows = await verifyRows('0162');
    expect(rows.length).toBe(3);
    for (const r of rows) expect(r.result, r.check_name).toBe('PASS');
  });

  it('TEST-MTR7-M162-02 without auth.sessions (not a Supabase database) the function cannot tell, and the API lets the token through', async () => {
    const checker = createSessionChecker(env.db, { cacheTtlMs: 0 });
    expect(await checker.isActive(OPEN, USER)).toBeNull();
  });

  describe('with auth.sessions', () => {
    beforeAll(async () => {
      await q(`create schema if not exists auth;
               create table if not exists auth.sessions (id uuid primary key, user_id uuid not null, not_after timestamptz,
                                                         created_at timestamptz not null default now())`);
      await q(
        `insert into auth.sessions (id, user_id, not_after) values ($1, $4, null), ($2, $4, now() - interval '1 minute'), ($3, $4, null)`,
        [OPEN, TIMED_OUT, SIGNED_OUT, USER],
      );
    });

    it('TEST-MTR7-M162-03 the API role reads only a yes or no: open, past its time box, another user, signed out', async () => {
      const checker = createSessionChecker(env.db, { cacheTtlMs: 0 });
      expect(await checker.isActive(OPEN, USER)).toBe(true);
      expect(await checker.isActive(TIMED_OUT, USER)).toBe(false);
      expect(await checker.isActive(OPEN, OTHER_USER)).toBe(false);
      await q(`delete from auth.sessions where id = $1`, [SIGNED_OUT]);
      expect(await checker.isActive(SIGNED_OUT, USER)).toBe(false);
      expect(await checker.isActive('not-a-uuid', USER)).toBe(false);
      // The API role itself cannot read the auth schema: the function is the only way in.
      const c = new pg.Client({ connectionString: env.apiDatabaseUrl });
      await c.connect();
      try {
        await expect(c.query('select count(*) from auth.sessions')).rejects.toThrow(/permission denied/);
      } finally {
        await c.end();
      }
    });

    it('TEST-MTR7-M162-04 "Sign out other devices" then a request from the other browser: refused at once with 401, and the web app signs it out', async () => {
      const other = '4e5f6a7b-8c9d-4e0f-9a1b-3c4d5e6f7a8b';
      await q(`insert into auth.sessions (id, user_id) values ($1, $2)`, [other, USER]);
      const app = createTestApp({
        auth: supabaseAuth({
          verifier: {
            verify: () =>
              Promise.resolve({
                subject: USER,
                tenantId: env.A.tenantId,
                aal: 'aal1',
                mfaVerifiedAt: null,
                sessionId: other,
              }),
          },
          resolver: { resolve: () => Promise.resolve(testPrincipal()) },
          sessions: createSessionChecker(env.db, { cacheTtlMs: 0 }),
        }),
      });
      const before = await request(app).get('/v1/does-not-exist').set('Authorization', 'Bearer aaa.bbb.ccc');
      expect(before.status).toBe(404); // authenticated, then no such route

      await q(`delete from auth.sessions where id = $1`, [other]); // what Supabase does for signOut({ scope: 'others' })
      const after = await request(app).get('/v1/does-not-exist').set('Authorization', 'Bearer aaa.bbb.ccc');
      expect(after.status).toBe(401);
      expect(ErrorEnvelope.parse(after.body).error.code).toBe('UNAUTHENTICATED');
    });

    it('TEST-MTR7-M162-05 an open session is remembered for the cache time only; a signed-out one is never remembered as open', async () => {
      const s = '5f6a7b8c-9d0e-4f1a-8b2c-4d5e6f7a8b9c';
      await q(`insert into auth.sessions (id, user_id) values ($1, $2)`, [s, USER]);
      let t = 1_000;
      const checker = createSessionChecker(env.db, { cacheTtlMs: 5_000, now: () => t });
      expect(await checker.isActive(s, USER)).toBe(true);
      await q(`delete from auth.sessions where id = $1`, [s]);
      t += 4_999;
      expect(await checker.isActive(s, USER)).toBe(true); // still within the cache time
      t += 2;
      expect(await checker.isActive(s, USER)).toBe(false);
      expect(await checker.isActive(s, USER)).toBe(false);
    });
  });

  it('TEST-MTR7-M162-06 without migration 0162 the check is skipped with one warning, and found again once the function exists', async () => {
    await q(`alter function app.auth_session_active(uuid, uuid) rename to auth_session_active_hidden`);
    try {
      let t = 0;
      const onUnavailable = vi.fn();
      const checker = createSessionChecker(env.db, { cacheTtlMs: 0, onUnavailable, now: () => t });
      expect(await checker.isActive(OPEN, USER)).toBeNull();
      expect(await checker.isActive(OPEN, USER)).toBeNull();
      expect(onUnavailable).toHaveBeenCalledOnce();
      expect(onUnavailable.mock.calls[0]![0]).toMatch(/migration 0162/);
      expect(onUnavailable.mock.calls[0]![0]).not.toContain(OPEN);

      await q(`alter function app.auth_session_active_hidden(uuid, uuid) rename to auth_session_active`);
      t += 60_001;
      expect(await checker.isActive(OPEN, USER)).toBe(true);
    } finally {
      await q(`do $$ begin
                 if to_regprocedure('app.auth_session_active_hidden(uuid, uuid)') is not null then
                   alter function app.auth_session_active_hidden(uuid, uuid) rename to auth_session_active;
                 end if;
               end $$`);
    }
  });
});
