-- Verify migration 0174 (fee disclosure and KFS receipt). Read-only; every row is PASS or FAIL, never an error: relations through
-- to_regclass, grants through pg_class.relacl, no column read by name (tools/apply-hosted-migration.ts rules 1-3).
SET search_path = app, extensions, public;

SELECT 'table: fee_disclosure exists' AS check_name,
       CASE WHEN to_regclass('app.fee_disclosure') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result
UNION ALL SELECT 'trigger: fee_disclosure append-only',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'fee_disclosure' AND t.tgname = 'fee_disclosure_append_only')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'foreign key: fee_disclosure names a loan_application of the same tenant',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'fee_disclosure' AND con.contype = 'f'
                            AND pg_get_constraintdef(con.oid) LIKE '%loan_application(tenant_id, id)%')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'rls: fee_disclosure tenant_isolation policy, RLS enabled',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'fee_disclosure' AND policyname = 'tenant_isolation')
             AND COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('app.fee_disclosure')), false)
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'grants: dsa_app may select and insert fee_disclosure, never update or delete',
       CASE WHEN EXISTS (
              SELECT 1 FROM pg_class c
               WHERE c.oid = to_regclass('app.fee_disclosure') AND c.relacl IS NOT NULL
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'SELECT')
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'INSERT')
                 AND NOT EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type IN ('UPDATE', 'DELETE')))
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL
SELECT 'table: kfs_receipt exists' AS check_name,
       CASE WHEN to_regclass('app.kfs_receipt') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result
UNION ALL SELECT 'trigger: kfs_receipt append-only',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'kfs_receipt' AND t.tgname = 'kfs_receipt_append_only')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'foreign key: kfs_receipt names a sanction of the same tenant',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'kfs_receipt' AND con.contype = 'f'
                            AND pg_get_constraintdef(con.oid) LIKE '%sanction(tenant_id, id)%')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'rls: kfs_receipt tenant_isolation policy, RLS enabled',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'kfs_receipt' AND policyname = 'tenant_isolation')
             AND COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('app.kfs_receipt')), false)
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'grants: dsa_app may select and insert kfs_receipt, never update or delete',
       CASE WHEN EXISTS (
              SELECT 1 FROM pg_class c
               WHERE c.oid = to_regclass('app.kfs_receipt') AND c.relacl IS NOT NULL
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'SELECT')
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'INSERT')
                 AND NOT EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type IN ('UPDATE', 'DELETE')))
            THEN 'PASS' ELSE 'FAIL' END
;
