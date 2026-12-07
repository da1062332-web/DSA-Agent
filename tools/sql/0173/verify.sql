-- Verify migration 0173 (connector compliance records: undertaking, certification, training). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'table: connector_compliance_record exists' AS check_name,
       CASE WHEN to_regclass('app.connector_compliance_record') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraint: each kind carries exactly its own fields',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'connector_compliance_record'
                            AND con.conname = 'connector_compliance_record_shape')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'foreign key: a record names a connector of the same tenant',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'connector_compliance_record' AND con.contype = 'f'
                            AND pg_get_constraintdef(con.oid) LIKE '%(tenant_id, connector_id)%connector(tenant_id, id)%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: append-only',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'connector_compliance_record'
                            AND t.tgname = 'connector_compliance_record_append_only')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: tenant_isolation policy, RLS enabled',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'connector_compliance_record'
                          AND policyname = 'tenant_isolation')
             AND COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('app.connector_compliance_record')), false)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may select and insert, never update or delete',
       -- Read from pg_class.relacl (aclexplode), as tools/apply-hosted-migration.ts asks: answerable without error by a low-privilege
       -- role on a database without the table (no row, so FAIL).
       CASE WHEN EXISTS (
              SELECT 1 FROM pg_class c
               WHERE c.oid = to_regclass('app.connector_compliance_record') AND c.relacl IS NOT NULL
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'SELECT')
                 AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type = 'INSERT')
                 AND NOT EXISTS (SELECT 1 FROM aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                              WHERE r.rolname = 'dsa_app' AND a.privilege_type IN ('UPDATE', 'DELETE')))
            THEN 'PASS' ELSE 'FAIL' END
;
