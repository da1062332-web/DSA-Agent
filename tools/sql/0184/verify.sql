-- Verify migration 0184 (platform.users and platform_active_users for the super admin). Read-only. Every row is PASS or FAIL, never an error.
-- Run with: npm run apply:hosted -w @dsa/tools -- 0184 (dry run; the wrapper sets the search_path too).
SET search_path = app, extensions, public;

SELECT 'permission: platform.users is in the catalogue' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'platform.users')
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grant: ROLE-PLATFORM-SUPERADMIN holds platform.users',
       CASE WHEN EXISTS (SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
                          WHERE r.code = 'ROLE-PLATFORM-SUPERADMIN' AND rp.permission_code = 'platform.users')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: only the super admin holds platform.users (support and every customer-tenant role do not)',
       CASE WHEN NOT EXISTS (SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
                              WHERE rp.permission_code = 'platform.users' AND r.code <> 'ROLE-PLATFORM-SUPERADMIN')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: platform_active_users exists and is SECURITY DEFINER',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'platform_active_users' AND p.prosecdef)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: not executable by PUBLIC, anon, authenticated or service_role; executable by dsa_app',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'platform_active_users'
                            AND has_function_privilege('dsa_app', p.oid, 'EXECUTE')
                            AND NOT has_function_privilege('public', p.oid, 'EXECUTE')
                            AND NOT EXISTS (SELECT 1 FROM pg_roles ro WHERE ro.rolname IN ('anon', 'authenticated', 'service_role')
                                              AND has_function_privilege(ro.oid, p.oid, 'EXECUTE')))
            THEN 'PASS' ELSE 'FAIL' END
;
