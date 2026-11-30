-- Verify migration 0155 (automatic credit review). Read-only. Each row is PASS or FAIL; a missing object is a FAIL row, never an error.
-- Expect no FAIL row after the apply; before it, every row FAILs.
WITH t AS (
  SELECT c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname = 'application_auto_review'
),
grants AS (
  SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
    FROM information_schema.role_table_grants
   WHERE table_schema = 'app' AND grantee = 'dsa_app' AND table_name = 'application_auto_review'
)
SELECT 'application_auto_review exists' AS "check",
       CASE WHEN (SELECT count(*) FROM t) = 1 THEN 'PASS' ELSE 'FAIL' END AS result, '' AS detail
UNION ALL SELECT 'row level security is on and forced',
       CASE WHEN EXISTS (SELECT 1 FROM t WHERE relrowsecurity AND relforcerowsecurity) THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the tenant_isolation policy exists',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'application_auto_review'
                          AND policyname = 'tenant_isolation') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'one open run per file (application_auto_review_one_open)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'application_auto_review_one_open')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app holds SELECT, INSERT, UPDATE and no DELETE',
       CASE WHEN (SELECT privs FROM grants) = 'INSERT,SELECT,UPDATE' THEN 'PASS' ELSE 'FAIL' END,
       coalesce((SELECT privs FROM grants), 'no grants')
UNION ALL SELECT 'feature flag application.auto_credit_review is defined, TENANT scope',
       CASE WHEN EXISTS (SELECT 1 FROM app.feature_flag WHERE key = 'application.auto_credit_review' AND scope = 'TENANT')
            THEN 'PASS' ELSE 'FAIL' END, '';
