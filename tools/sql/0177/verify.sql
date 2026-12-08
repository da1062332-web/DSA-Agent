-- Verify migration 0177 (customer feedback). Read-only; every row is PASS or FAIL. Runs before the migration too (no casts to regclass).
SET search_path = app, extensions, public;

SELECT 'tables: the three exist' AS check_name,
       CASE WHEN to_regclass('app.feedback_setting') IS NOT NULL AND to_regclass('app.feedback_request') IS NOT NULL
             AND to_regclass('app.feedback_response') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'rls: all three have RLS enabled and forced',
       CASE WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('feedback_setting', 'feedback_request', 'feedback_response')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 3 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: each has its tenant isolation policy',
       CASE WHEN (SELECT count(*) FROM pg_policies WHERE schemaname = 'app'
                    AND policyname IN ('feedback_setting_tenant_isolation', 'feedback_request_tenant_isolation',
                                       'feedback_response_tenant_isolation')) = 3 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: dsa_app can select, insert and update the three and cannot delete',
       CASE WHEN (SELECT count(*) FROM information_schema.role_table_grants
                   WHERE grantee = 'dsa_app' AND table_schema = 'app'
                     AND table_name IN ('feedback_setting', 'feedback_request', 'feedback_response')
                     AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE')) = 9
             AND NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants
                   WHERE grantee = 'dsa_app' AND table_schema = 'app'
                     AND table_name IN ('feedback_setting', 'feedback_request', 'feedback_response')
                     AND privilege_type = 'DELETE') THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraints: one request per application, one answer per request, the review rule',
       CASE WHEN (SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
                   WHERE n.nspname = 'app'
                     AND c.conname IN ('feedback_request_application_uq', 'feedback_response_request_uq',
                                       'feedback_response_review_rule_check', 'feedback_response_decision_check',
                                       'feedback_request_state_check', 'feedback_setting_link_check')) = 6
            THEN 'PASS' ELSE 'FAIL' END;
