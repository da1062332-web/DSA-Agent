-- Verify migration 0123 (P4-04 product variants). Owner: Dipanshu.
-- Read-only. Each row is PASS or FAIL; expect no FAIL row after the apply (and FAIL rows before it).
SET search_path = app, extensions, public;

SELECT 'loan_application.product_variant exists, NOT NULL, default FRESH' AS "check",
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'loan_application' AND column_name = 'product_variant'
                            AND is_nullable = 'NO' AND column_default LIKE '''FRESH''%')
            THEN 'PASS' ELSE 'FAIL' END AS result,
       '' AS detail
UNION ALL SELECT 'loan_application.top_up_of_application_id exists',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'loan_application' AND column_name = 'top_up_of_application_id')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the variant and top-up checks and the top-up foreign key exist',
       CASE WHEN (SELECT count(*) FROM pg_constraint
                   WHERE conrelid = to_regclass('app.loan_application')
                     AND conname IN ('loan_application_product_variant_check', 'loan_application_top_up_check',
                                     'loan_application_top_up_fkey')) = 3
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'application_transfer_detail and application_insurance_line exist',
       CASE WHEN to_regclass('app.application_transfer_detail') IS NOT NULL
             AND to_regclass('app.application_insurance_line') IS NOT NULL
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'no loan account number column on the transfer detail (S3 rule)',
       CASE WHEN to_regclass('app.application_transfer_detail') IS NULL THEN 'FAIL'
            WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'app' AND table_name = 'application_transfer_detail'
                                AND column_name ~ '(account|lan$|loan_no)')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'row-level security is enabled and forced on both new tables',
       CASE WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('application_transfer_detail', 'application_insurance_line')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the tenant_isolation policy exists on both new tables',
       CASE WHEN (SELECT count(*) FROM pg_policies
                   WHERE schemaname = 'app' AND tablename IN ('application_transfer_detail', 'application_insurance_line')
                     AND policyname = 'tenant_isolation') = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app may delete a transfer detail but not an insurance line',
       CASE WHEN to_regclass('app.application_transfer_detail') IS NULL OR to_regclass('app.application_insurance_line') IS NULL
            THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.application_transfer_detail', 'DELETE')
             AND has_table_privilege('dsa_app', 'app.application_insurance_line', 'INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.application_insurance_line', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END, '';
