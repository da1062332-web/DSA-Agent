-- Verify migration 0180 (F-04 staff incentives). Read-only; every row is PASS or FAIL. Runs before the migration too (no casts to regclass),
-- where the rows read FAIL.
SET search_path = app, extensions, public;

SELECT 'tables: staff_incentive_plan, staff_incentive_run and staff_incentive_line exist' AS check_name,
       CASE WHEN to_regclass('app.staff_incentive_plan') IS NOT NULL AND to_regclass('app.staff_incentive_run') IS NOT NULL
             AND to_regclass('app.staff_incentive_line') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'rls: RLS enabled and forced, with the tenant_isolation policy, on all three tables',
       CASE WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('staff_incentive_plan', 'staff_incentive_run', 'staff_incentive_line')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 3
             AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
                   AND tablename IN ('staff_incentive_plan', 'staff_incentive_run', 'staff_incentive_line')) = 3
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may select, insert and update the three tables and never delete',
       CASE WHEN (SELECT count(*) FROM information_schema.role_table_grants
                   WHERE grantee = 'dsa_app' AND table_schema = 'app'
                     AND table_name IN ('staff_incentive_plan', 'staff_incentive_run', 'staff_incentive_line')
                     AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE')) = 9
             AND NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants
                              WHERE grantee = 'dsa_app' AND table_schema = 'app'
                                AND table_name IN ('staff_incentive_plan', 'staff_incentive_run', 'staff_incentive_line')
                                AND privilege_type = 'DELETE')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rules: the preparer cannot approve, a line adds up, the slabs are checked, one live run per month',
       CASE WHEN (SELECT count(*) FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
                   WHERE n.nspname = 'app' AND k.conname IN ('staff_incentive_run_sod_check', 'staff_incentive_line_adds_up',
                                                             'staff_incentive_plan_slabs_check')) = 3
             AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'staff_incentive_run_period_uq')
             AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'staff_incentive_slabs_ok' AND p.provolatile = 'i')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permissions: incentive.read, incentive.manage and incentive.approve are in the catalogue',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('incentive.read', 'incentive.manage', 'incentive.approve')) = 3
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: every customer-tenant owner, finance executive and branch manager role holds its incentive codes',
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'incentive.read')
             AND NOT EXISTS (
               SELECT 1 FROM app.role r
                 JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
                 JOIN (VALUES ('ROLE-ORG-OWNER', 'incentive.read'), ('ROLE-ORG-OWNER', 'incentive.manage'),
                              ('ROLE-ORG-OWNER', 'incentive.approve'), ('ROLE-FINANCE-EXEC', 'incentive.read'),
                              ('ROLE-FINANCE-EXEC', 'incentive.manage'), ('ROLE-BRANCH-MGR', 'incentive.read')) AS w(role_code, code)
                   ON w.role_code = r.code
                WHERE NOT EXISTS (SELECT 1 FROM app.role_permission rp WHERE rp.role_id = r.id AND rp.permission_code = w.code))
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: incentive.approve is held by no role other than the DSA owner',
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'incentive.approve')
             AND NOT EXISTS (SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id
                              WHERE rp.permission_code = 'incentive.approve' AND r.code <> 'ROLE-ORG-OWNER')
       THEN 'PASS' ELSE 'FAIL' END;
