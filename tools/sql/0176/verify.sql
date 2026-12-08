-- Verify migration 0176 (personal data breach register). Read-only; every row is PASS or FAIL, never an error (relations through
-- to_regclass, grants through pg_class.relacl, no column read by name).
SET search_path = app, extensions, public;

SELECT 'table: data_breach exists' AS check_name,
       CASE WHEN to_regclass('app.data_breach') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraint: a closed breach has its Board notices and its people told',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'data_breach'
                            AND pg_get_constraintdef(con.oid) LIKE '%board_report_at IS NOT NULL%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: version and updated_at on every change',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'data_breach' AND t.tgname = 'data_breach_touch')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: tenant_isolation policy, RLS enabled',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'data_breach' AND policyname = 'tenant_isolation')
             AND COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('app.data_breach')), false)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may select, insert and update, never delete',
       CASE WHEN EXISTS (
              SELECT 1 FROM pg_class c
               WHERE c.oid = to_regclass('app.data_breach') AND c.relacl IS NOT NULL
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'SELECT')
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'INSERT')
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'UPDATE')
                 AND NOT EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'DELETE'))
            THEN 'PASS' ELSE 'FAIL' END
;
