-- Migration 0162 (owner: Prathamesh, guest work in Dev 1's auth lane; manual test re-test 7 of 2026-12-03, AUTH-03, DEF-23). Not applied to hosted.
-- Number: the next after 0161 that no lane reserved; Prathamesh's range 0130 to 0139 is used up.
-- Why: "Sign out other devices" (Security page) ends the other sessions in Supabase Auth (auth.sessions rows are deleted), but the API checked
--   only the access token's signature and expiry. The other browser kept working until its token ran out, up to an hour (jwt_expiry 3600).
--   The API now also asks whether the token's session (its session_id claim) still exists. The API's role dsa_api cannot read the auth
--   schema, and must not, so this one function answers that question and nothing else.
--
-- What it does (additive): creates app.auth_session_active(session_id uuid, user_id uuid) returns boolean:
--   true   the session exists, belongs to that user, and is not past its not_after (Supabase's session time box);
--   false  it was signed out (deleted), belongs to someone else, or is past not_after;
--   NULL   this database has no auth.sessions (a plain Postgres test database, not Supabase): the API cannot tell and lets the token through.
--   SECURITY DEFINER with an empty search_path (every name is schema-qualified), STABLE, returns one boolean: no session data leaves it.
--   EXECUTE is revoked from PUBLIC and Supabase's API roles and granted to dsa_app only. The function lives in schema app, which the Data
--   API does not expose.
--   Written in plpgsql so it can be created on a database without the auth schema; the query is planned only when auth.sessions exists.
--
-- Needs: schema app (M-000), role dsa_app. Runs as the migration owner (postgres), which can read auth.sessions on Supabase.
-- Apply it BEFORE the API code of the same change (apps/api/src/http/session-check.ts). The API tolerates its absence (it logs a warning and
-- skips the check), so the order is not fatal, but the check does nothing until it is applied. Idempotent (CREATE OR REPLACE).
-- Verify: tools/sql/0162/verify.sql. Rollback: tools/sql/0162/rollback.sql.

SET search_path = app, extensions, public;

CREATE OR REPLACE FUNCTION app.auth_session_active(p_session_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF pg_catalog.to_regclass('auth.sessions') IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN EXISTS (
    SELECT 1
      FROM auth.sessions s
     WHERE s.id = p_session_id
       AND s.user_id = p_user_id
       AND (s.not_after IS NULL OR s.not_after > pg_catalog.now())
  );
END;
$$;

COMMENT ON FUNCTION app.auth_session_active(uuid, uuid) IS
  'M-162: true when the Supabase Auth session exists for that user and is not past not_after; NULL without auth.sessions. Used by the API to refuse tokens of signed-out sessions (DEF-23).';

REVOKE ALL ON FUNCTION app.auth_session_active(uuid, uuid) FROM PUBLIC;
-- Supabase's default privileges can hand new functions to its own API roles; least privilege says they get nothing (as M-050 does). These
-- roles do not exist on a plain PostgreSQL, hence the check.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION app.auth_session_active(uuid, uuid) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION app.auth_session_active(uuid, uuid) TO dsa_app;
