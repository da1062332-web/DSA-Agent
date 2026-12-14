-- Verify migration 0194 (calling lists). Read-only. Every row is PASS or FAIL, never an error.
-- Run with: npm run apply:hosted -w @dsa/tools -- 0194 (dry run; the wrapper sets the search_path too).
SET search_path = app, extensions, public;

SELECT 'table: calling_list and calling_list_entry exist' AS check_name,
       CASE WHEN to_regclass('app.calling_list') IS NOT NULL AND to_regclass('app.calling_list_entry') IS NOT NULL
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'rls: both tables have the tenant_isolation policy and row security on',
       CASE WHEN (SELECT count(*) FROM pg_policies WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
                   AND tablename IN ('calling_list', 'calling_list_entry')) = 2
             AND (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('calling_list', 'calling_list_entry') AND c.relrowsecurity) = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: dsa_app cannot delete from either table',
       CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants
                              WHERE grantee = 'dsa_app' AND table_schema = 'app' AND privilege_type = 'DELETE'
                                AND table_name IN ('calling_list', 'calling_list_entry'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permission: both codes are in the catalogue',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('calling_list.manage', 'calling_list.work')) = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: every tenant Owner holds calling_list.manage and every Telecaller calling_list.work',
       CASE WHEN EXISTS (SELECT 1 FROM app.role r WHERE r.code = 'ROLE-ORG-OWNER')
             AND NOT EXISTS (
               SELECT 1 FROM app.role r
                 JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
                 JOIN (VALUES ('ROLE-ORG-OWNER', 'calling_list.manage'), ('ROLE-SALES-EXEC', 'calling_list.work'))
                        AS w(role_code, permission_code) ON w.role_code = r.code
                WHERE NOT EXISTS (SELECT 1 FROM app.role_permission rp
                                   WHERE rp.role_id = r.id AND rp.tenant_id = r.tenant_id
                                     AND rp.permission_code = w.permission_code))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'preset: the Small DSA Telecaller list includes calling_list.work',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'platform_apply_role_preset' AND p.prosrc LIKE '%calling_list.work%')
            THEN 'PASS' ELSE 'FAIL' END
;
