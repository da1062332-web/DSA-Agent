-- Verify migration 0171 (visit_plan). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'table: visit_plan exists' AS check_name,
       CASE WHEN to_regclass('app.visit_plan') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'rls: visit_plan has RLS enabled and forced',
       CASE WHEN EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'visit_plan' AND c.relrowsecurity AND c.relforcerowsecurity)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: the tenant isolation policy exists',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'visit_plan'
                            AND policyname = 'visit_plan_tenant_isolation') THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: dsa_app can select, insert and update visit_plan and cannot delete',
       CASE WHEN has_table_privilege('dsa_app', 'app.visit_plan', 'SELECT')
             AND has_table_privilege('dsa_app', 'app.visit_plan', 'INSERT')
             AND has_table_privilege('dsa_app', 'app.visit_plan', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.visit_plan', 'DELETE') THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraints: the status, location and consent checks are present',
       CASE WHEN (SELECT count(*) FROM pg_constraint
                   WHERE conrelid = 'app.visit_plan'::regclass
                     AND conname IN ('visit_plan_done_activity_check', 'visit_plan_done_time_check', 'visit_plan_missed_reason_check',
                                     'visit_plan_location_pair_check', 'visit_plan_location_consent_check',
                                     'visit_plan_location_range_check', 'visit_plan_accuracy_check')) = 7
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'index: one live plan per person, day and record',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'visit_plan_live_subject_uq')
            THEN 'PASS' ELSE 'FAIL' END;
