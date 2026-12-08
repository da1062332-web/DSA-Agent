-- Verify migration 0179 (F-08 Account Aggregator consent). Read-only; every row is PASS or FAIL. Runs before the migration too (no casts to
-- regclass), where the rows read FAIL.
SET search_path = app, extensions, public;

SELECT 'table: aa_consent_request exists' AS check_name,
       CASE WHEN to_regclass('app.aa_consent_request') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'rls: aa_consent_request has RLS enabled and forced, with its tenant policy',
       CASE WHEN EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'aa_consent_request' AND c.relrowsecurity AND c.relforcerowsecurity)
             AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'aa_consent_request'
                          AND policyname = 'tenant_isolation') THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: dsa_app can select, insert and update aa_consent_request and cannot delete',
       CASE WHEN (SELECT count(*) FROM information_schema.role_table_grants
                   WHERE grantee = 'dsa_app' AND table_schema = 'app' AND table_name = 'aa_consent_request'
                     AND privilege_type IN ('SELECT', 'INSERT', 'UPDATE')) = 3
             AND NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants
                   WHERE grantee = 'dsa_app' AND table_schema = 'app' AND table_name = 'aa_consent_request'
                     AND privilege_type = 'DELETE') THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'consent: the purpose list has BANK_STATEMENT_AA and still has every earlier purpose',
       CASE WHEN (SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
                   WHERE n.nspname = 'app' AND t.relname = 'consent_record' AND c.contype = 'c'
                     AND pg_get_constraintdef(c.oid) NOT LIKE '%purpose_target%'
                     AND pg_get_constraintdef(c.oid) LIKE '%''BANK_STATEMENT_AA''%'
                     AND pg_get_constraintdef(c.oid) LIKE '%''CONTACT''%' AND pg_get_constraintdef(c.oid) LIKE '%''LOAN_PROCESSING''%'
                     AND pg_get_constraintdef(c.oid) LIKE '%''SHARE_WITH_LENDER''%' AND pg_get_constraintdef(c.oid) LIKE '%''VERIFICATION_CHECK''%'
                     AND pg_get_constraintdef(c.oid) LIKE '%''MARKETING''%' AND pg_get_constraintdef(c.oid) LIKE '%''BANK_STATEMENT_ANALYSIS''%'
                     AND pg_get_constraintdef(c.oid) LIKE '%''BUREAU_PULL''%' AND pg_get_constraintdef(c.oid) LIKE '%''CALL_RECORDING''%') = 1
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'analysis: bank_statement_analysis has aa_consent_request_id, its foreign key and the source rule',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'bank_statement_analysis'
                          AND column_name = 'aa_consent_request_id')
             AND (SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
                   WHERE n.nspname = 'app' AND c.conname IN ('bank_statement_analysis_aa_consent_fk', 'bank_statement_analysis_source_check')) = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'indexes: one handle per request, one live request per application, one analysis per request',
       CASE WHEN (SELECT count(*) FROM pg_indexes WHERE schemaname = 'app'
                   AND indexname IN ('aa_consent_request_vendor_ref_uq', 'aa_consent_request_live_uq', 'bank_statement_analysis_aa_uq')) = 3
            THEN 'PASS' ELSE 'FAIL' END;
