// Signed-out sessions (Dev 1's auth lane; guest work by Prathamesh for the manual test re-test 7 of 2026-12-03, AUTH-03, DEF-23).
// A Supabase access token stays valid until it expires (an hour) even after its session was signed out: "Sign out other devices", a sign-out,
// or an administrator ending the session. So, besides the signature and expiry, the API asks whether the token's session still exists, through
// app.auth_session_active (migration 0162): the API's role cannot read the auth schema itself, and does not need to.
//
// Cost: one small query per request, by primary key. An open session is remembered for a few seconds (cacheTtlMs), so a signed-out device is
// refused within that time. A signed-out session is never remembered as open.
// Without migration 0162 (or on a plain Postgres database without auth.sessions) the answer is "cannot tell" and the token is let through, as
// before 0162: the check adds protection and must not take the API down. A warning is logged, and the function is looked for again a minute later.
import type { Database } from '@dsa/contracts';
import { sql, type Kysely } from 'kysely';

export interface SessionChecker {
  /** true: the session is open; false: signed out, past its time box, or not this user's; null: cannot tell (see the header). */
  isActive(sessionId: string, userId: string): Promise<boolean | null>;
}

export interface SessionCheckerOptions {
  /** How long an open session is remembered, in milliseconds. Default 5000. 0 asks the database on every request. */
  cacheTtlMs?: number;
  /** At most this many sessions are remembered. Default 10000. */
  maxEntries?: number;
  /** Called (with a reason, never a session or user id) when the check cannot run: migration 0162 missing. */
  onUnavailable?: (reason: string) => void;
  /** Clock in milliseconds, for tests. */
  now?: () => number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Postgres undefined_function: migration 0162 is not applied. */
const UNDEFINED_FUNCTION = '42883';
const RETRY_UNAVAILABLE_MS = 60_000;

export function createSessionChecker(db: Kysely<Database>, opts: SessionCheckerOptions = {}): SessionChecker {
  const ttl = opts.cacheTtlMs ?? 5_000;
  const maxEntries = opts.maxEntries ?? 10_000;
  const now = opts.now ?? Date.now;
  const open = new Map<string, number>(); // key -> remembered until (ms)
  let unavailableUntil = 0;

  return {
    async isActive(sessionId, userId) {
      // Supabase session and user ids are UUIDs. A token that names anything else matches no session.
      if (!UUID.test(sessionId) || !UUID.test(userId)) return false;
      const key = `${sessionId}:${userId}`;
      const t = now();
      const until = open.get(key);
      if (until !== undefined) {
        if (until > t) return true;
        open.delete(key);
      }
      if (unavailableUntil > t) return null;

      let active: boolean | null;
      try {
        const r = await sql<{
          active: boolean | null;
        }>`select app.auth_session_active(${sessionId}::uuid, ${userId}::uuid) as active`.execute(db);
        active = r.rows[0]?.active ?? null;
      } catch (err) {
        if ((err as { code?: unknown }).code !== UNDEFINED_FUNCTION) throw err;
        unavailableUntil = t + RETRY_UNAVAILABLE_MS;
        opts.onUnavailable?.(
          'app.auth_session_active is missing (migration 0162 not applied): tokens of signed-out sessions are accepted until they expire',
        );
        return null;
      }

      if (active === true && ttl > 0) {
        if (open.size >= maxEntries) open.delete(open.keys().next().value!);
        open.set(key, t + ttl);
      }
      return active;
    },
  };
}
