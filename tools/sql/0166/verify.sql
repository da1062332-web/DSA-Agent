-- Verify migration 0166 (lender match override, TC-WF3-014). Read-only. Every row is PASS or FAIL, never an error.
--
-- Run twice, once BEFORE the apply and once after, through a read-only connection. A relation is named with to_regclass(...) and
-- a policy or trigger is read through the catalogue, so the statement still parses before the table exists.
SET search_path = app, extensions, public;

SELECT 'table: lender_match_override exists' AS check_name,
       CASE WHEN to_regclass('app.lender_match_override') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'trigger: lender_match_override refuses UPDATE and DELETE (append-only)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger tg
                          JOIN pg_class rel ON rel.oid = tg.tgrelid
                          WHERE rel.relname = 'lender_match_override'
                            AND tg.tgname = 'lender_match_override_append_only'
                            AND NOT tg.tgisinternal)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: lender_match_override has the tenant_isolation policy',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                          WHERE schemaname = 'app' AND tablename = 'lender_match_override'
                            AND policyname = 'tenant_isolation')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: dsa_app can read and insert, and cannot update or delete',
       CASE WHEN to_regclass('app.lender_match_override') IS NULL THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.lender_match_override', 'SELECT')
             AND has_table_privilege('dsa_app', 'app.lender_match_override', 'INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.lender_match_override', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.lender_match_override', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permission: eligibility.override exists (reused, not created here)',
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'eligibility.override')
            THEN 'PASS' ELSE 'FAIL' END;
