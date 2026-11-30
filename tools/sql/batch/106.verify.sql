-- Verify migration 0106 (bank-statement analysis, task P4-15). Read-only. Each row is PASS or FAIL; a missing object is a FAIL row, never
-- an error (no row reads the new table directly, so the script also runs before the apply).
-- Expect no FAIL row after the apply; before it, every row FAILs except the full-account-number row, which holds while the table is absent.
WITH t AS (
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname = 'bank_statement_analysis'
),
cols AS (
  SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS type
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname = 'bank_statement_analysis' AND a.attnum > 0 AND NOT a.attisdropped
),
table_grants AS (
  SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
    FROM information_schema.role_table_grants
   WHERE table_schema = 'app' AND grantee = 'dsa_app' AND table_name = 'bank_statement_analysis'
),
purpose_check AS (
  SELECT pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%MARKETING%'
),
grants(role_code, permission_code) AS (VALUES
    ('ROLE-LOAN-OPS',  'bank_analysis.run'),
    ('ROLE-ORG-OWNER', 'bank_analysis.run'),
    ('ROLE-RM',        'bank_analysis.read')
  )
SELECT 'bank_statement_analysis exists' AS "check",
       CASE WHEN (SELECT count(*) FROM t) = 1 THEN 'PASS' ELSE 'FAIL' END AS result, '' AS detail
UNION ALL SELECT 'row level security is on and forced',
       CASE WHEN EXISTS (SELECT 1 FROM t WHERE relrowsecurity AND relforcerowsecurity) THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the tenant_isolation policy exists',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'bank_statement_analysis'
                          AND policyname = 'tenant_isolation') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'tenant_id, lock_version and the audit columns are present',
       CASE WHEN (SELECT count(*) FROM cols WHERE attname IN ('tenant_id', 'lock_version', 'created_at', 'created_by', 'updated_at',
                                                             'updated_by')) = 6 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'money is whole paise (bigint)',
       CASE WHEN (SELECT count(*) FROM cols WHERE attname IN ('avg_balance_paise', 'avg_salary_paise', 'emi_debits_paise')
                    AND type = 'bigint') = 3 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'no column can hold a full account number (only account_last4)',
       CASE WHEN NOT EXISTS (SELECT 1 FROM cols WHERE attname ILIKE '%account%' AND attname <> 'account_last4')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'account_last4 accepts exactly four digits',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = to_regclass('app.bank_statement_analysis')
                          AND pg_get_constraintdef(c.oid) LIKE '%account_last4%[0-9]{4}%') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'no retention column is set (retention pending owner approval)',
       CASE WHEN (SELECT count(*) FROM t) = 1 AND NOT EXISTS (SELECT 1 FROM cols WHERE attname ILIKE '%retention%' OR attname ILIKE '%purge%'
                                                                OR attname ILIKE '%expires%') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'vendor reference index exists (bank_statement_analysis_vendor_ref_uq)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND indexname = 'bank_statement_analysis_vendor_ref_uq')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app holds SELECT, INSERT, UPDATE and no DELETE',
       CASE WHEN (SELECT privs FROM table_grants) = 'INSERT,SELECT,UPDATE' THEN 'PASS' ELSE 'FAIL' END,
       coalesce((SELECT privs FROM table_grants), 'no grants')
UNION ALL SELECT 'consent purposes keep the five existing values and add BANK_STATEMENT_ANALYSIS',
       CASE WHEN (SELECT count(*) FROM purpose_check) = 1
             AND (SELECT def FROM purpose_check) LIKE '%CONTACT%' AND (SELECT def FROM purpose_check) LIKE '%LOAN_PROCESSING%'
             AND (SELECT def FROM purpose_check) LIKE '%SHARE_WITH_LENDER%' AND (SELECT def FROM purpose_check) LIKE '%VERIFICATION_CHECK%'
             AND (SELECT def FROM purpose_check) LIKE '%BANK_STATEMENT_ANALYSIS%' THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'both permission codes exist',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('bank_analysis.run', 'bank_analysis.read')) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'every non-platform tenant role holds its grant',
       CASE WHEN NOT EXISTS (
              SELECT 1 FROM grants g JOIN app.role r ON r.code = g.role_code
                JOIN app.tenant tn ON tn.id = r.tenant_id AND tn.tenant_type <> 'PLATFORM'
               WHERE NOT EXISTS (SELECT 1 FROM app.role_permission rp WHERE rp.role_id = r.id AND rp.permission_code = g.permission_code))
            THEN 'PASS' ELSE 'FAIL' END, '';
