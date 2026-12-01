-- Verify migration 0137 (the lender API connection, task P4-11). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply. Every check is answerable, without error, by a low-privilege role on
-- a database that does not have the migration yet: relations come from to_regclass, columns through information_schema, grants through aclexplode
-- (see the header of tools/apply-hosted-migration.ts).
SET search_path = app, extensions, public;

SELECT 'table: lender_api_connection exists' AS check_name,
       CASE WHEN to_regclass('app.lender_api_connection') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'columns: the connection holds the lender, provider, environment, vault reference, config, status map, webhook path and sync state',
       CASE WHEN (
         SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'lender_api_connection'
           AND column_name IN ('lender_id', 'capability', 'provider', 'environment', 'credentials_ref', 'config', 'status_map', 'webhook_path_id',
                               'active', 'last_sync_at', 'last_sync_outcome', 'lock_version')
       ) = 12 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: row-level security is on and the tenant_isolation policy exists',
       CASE WHEN to_regclass('app.lender_api_connection') IS NOT NULL
             AND (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('app.lender_api_connection'))
             AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lender_api_connection' AND policyname = 'tenant_isolation')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: lender_api_status_map_ok exists (every status word maps to a status a lender may report)',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'app' AND p.proname = 'lender_api_status_map_ok' AND p.provolatile = 'i'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraints: the status map, the config and the vault reference are checked, the reference belongs to the same tenant and environment, and a connection is switched on only with a status map',
       CASE WHEN to_regclass('app.lender_api_connection') IS NOT NULL AND (
         SELECT count(*) FROM pg_constraint k
         WHERE k.conrelid = to_regclass('app.lender_api_connection') AND k.contype = 'c'
           AND (pg_get_constraintdef(k.oid) LIKE '%lender_api_status_map_ok%'
             OR pg_get_constraintdef(k.oid) LIKE '%password|secret|apikey|token|bearer|privatekey%'
             OR pg_get_constraintdef(k.oid) LIKE '%vault://%'
             OR k.conname IN ('lender_api_connection_active_has_map', 'lender_api_connection_credentials_own_tenant'))
       ) >= 5 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'unique: one connection per lender and environment, and a webhook path belongs to one connection',
       CASE WHEN to_regclass('app.lender_api_connection') IS NOT NULL
             AND (SELECT count(*) FROM pg_constraint k WHERE k.conrelid = to_regclass('app.lender_api_connection') AND k.contype = 'u') >= 3
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'foreign key: the lender must exist in the same tenant',
       CASE WHEN to_regclass('app.lender_api_connection') IS NOT NULL
             AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('app.lender_api_connection') AND k.contype = 'f' AND k.confrelid = to_regclass('app.lender'))
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: a connection is touched on update and never deleted',
       CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgname IN ('lender_api_connection_touch', 'lender_api_connection_no_delete') AND NOT tgisinternal) = 2
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app reads, inserts and updates a connection and cannot delete it',
       CASE WHEN to_regclass('app.lender_api_connection') IS NULL THEN 'FAIL' ELSE (
         SELECT CASE WHEN count(*) FILTER (WHERE a.privilege_type = 'SELECT') = 1
                      AND count(*) FILTER (WHERE a.privilege_type = 'INSERT') = 1
                      AND count(*) FILTER (WHERE a.privilege_type = 'UPDATE') = 1
                      AND count(*) FILTER (WHERE a.privilege_type NOT IN ('SELECT', 'INSERT', 'UPDATE')) = 0
                     THEN 'PASS' ELSE 'FAIL' END
           FROM pg_class c
           CROSS JOIN LATERAL aclexplode(c.relacl) a
           JOIN pg_roles r ON r.oid = a.grantee
          WHERE c.oid = to_regclass('app.lender_api_connection') AND r.rolname = 'dsa_app'
       ) END

UNION ALL SELECT 'function: resolve_lender_api_entry is SECURITY DEFINER and answers only an active connection',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'app' AND p.proname = 'resolve_lender_api_entry' AND p.prosecdef
           AND pg_get_functiondef(p.oid) LIKE '%c.active%'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: resolve_lender_api_entry is executable by dsa_app and not by PUBLIC',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'app' AND p.proname = 'resolve_lender_api_entry'
           AND p.proacl IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)
           AND EXISTS (SELECT 1 FROM aclexplode(p.proacl) a JOIN pg_roles r ON r.oid = a.grantee WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'EXECUTE')
       ) THEN 'PASS' ELSE 'FAIL' END;
