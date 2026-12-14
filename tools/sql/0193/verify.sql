-- Verify migration 0193 (customer_bank_account). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'table: app.customer_bank_account exists' AS check_name,
       CASE WHEN to_regclass('app.customer_bank_account') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'rls: RLS enabled and forced with tenant_isolation policy',
       CASE WHEN EXISTS (
              SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'app' AND c.relname = 'customer_bank_account'
                 AND c.relrowsecurity AND c.relforcerowsecurity
            )
            AND EXISTS (
              SELECT 1 FROM pg_policies
               WHERE schemaname = 'app' AND tablename = 'customer_bank_account' AND policyname = 'tenant_isolation'
            )
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may select, insert and update customer_bank_account and never delete',
       CASE WHEN (
              SELECT count(*)
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) AS a
                JOIN pg_roles r ON r.oid = a.grantee
               WHERE n.nspname = 'app' AND c.relname = 'customer_bank_account'
                 AND r.rolname = 'dsa_app'
                 AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE')
            ) = 3
            AND NOT EXISTS (
              SELECT 1
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) AS a
                JOIN pg_roles r ON r.oid = a.grantee
               WHERE n.nspname = 'app' AND c.relname = 'customer_bank_account'
                 AND r.rolname = 'dsa_app'
                 AND a.privilege_type = 'DELETE'
            )
       THEN 'PASS' ELSE 'FAIL' END;
