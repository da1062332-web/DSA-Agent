-- Verify migration 0162 (the API's signed-out session check; manual test re-test 7 of 2026-12-03, AUTH-03, DEF-23). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply: before it, the function rows are FAIL.
-- Every check is answerable, without error, by a low-privilege role on a database that does not have the migration yet (see the header of
-- tools/apply-hosted-migration.ts): the function is looked up with to_regprocedure, the auth table through the catalogue (no schema USAGE needed).
SET search_path = app, extensions, public;

WITH fn AS (SELECT to_regprocedure('app.auth_session_active(uuid, uuid)')::oid AS oid),
     sess AS (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'auth' AND c.relname = 'sessions')
SELECT 'function: app.auth_session_active(uuid, uuid) exists, returns boolean, SECURITY DEFINER, STABLE, with a fixed search_path' AS check_name,
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_proc p, fn
          WHERE p.oid = fn.oid AND p.prosecdef AND p.provolatile = 's' AND p.prorettype = 'boolean'::regtype
            AND EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'))
       THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grants: dsa_app may execute it; PUBLIC, anon, authenticated and service_role may not',
       CASE WHEN (SELECT fn.oid IS NOT NULL FROM fn)
             AND (SELECT has_function_privilege('dsa_app', fn.oid, 'EXECUTE') FROM fn)
             AND EXISTS (SELECT 1 FROM pg_proc p, fn WHERE p.oid = fn.oid AND p.proacl IS NOT NULL)
             AND NOT EXISTS (SELECT 1 FROM pg_proc p, fn, aclexplode(p.proacl) a WHERE p.oid = fn.oid AND a.grantee = 0)
             AND NOT EXISTS (SELECT 1 FROM pg_roles r, fn
                              WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
                                AND has_function_privilege(r.oid, fn.oid, 'EXECUTE'))
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'auth: auth.sessions has the columns the function reads (id, user_id, not_after), or the database is not Supabase',
       CASE WHEN NOT EXISTS (SELECT 1 FROM sess) THEN 'PASS'
            WHEN (SELECT count(*) FROM pg_attribute a, sess
                   WHERE a.attrelid = sess.oid AND a.attname IN ('id', 'user_id', 'not_after') AND NOT a.attisdropped) = 3 THEN 'PASS'
            ELSE 'FAIL' END;
