-- Verify migration 0115 (dedupe depth: internal and lender dedupe, task P4-03). Read-only. Each row is PASS or FAIL; a missing object
-- is a FAIL row, never an error, so the script also runs before the apply (then every row FAILs).
WITH tbl AS (
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relkind = 'r' AND c.relname IN ('customer_duplicate_review', 'dedupe_result')
),
cols AS (
  SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname IN ('lead', 'duplicate_review') AND a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT c.relname, k.conname
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname IN ('lead', 'duplicate_review', 'customer_duplicate_review', 'dedupe_result')
),
pol AS (
  SELECT tablename FROM pg_policies WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
)
SELECT 'customer_duplicate_review and dedupe_result exist with forced RLS and the tenant_isolation policy' AS "check",
       CASE WHEN (SELECT count(*) FROM tbl WHERE relrowsecurity AND relforcerowsecurity) = 2
             AND (SELECT count(*) FROM pol WHERE tablename IN ('customer_duplicate_review', 'dedupe_result')) = 2
            THEN 'PASS' ELSE 'FAIL' END AS result,
       (SELECT coalesce(string_agg(relname, ','), 'none') FROM tbl) AS detail
UNION ALL SELECT 'lead.birth_year (smallint, nullable) with lead_birth_year_check and lead_dedupe_fuzzy_idx',
       CASE WHEN EXISTS (SELECT 1 FROM cols WHERE relname = 'lead' AND attname = 'birth_year' AND type = 'smallint' AND NOT attnotnull)
             AND EXISTS (SELECT 1 FROM cons WHERE conname = 'lead_birth_year_check')
             AND to_regclass('app.lead_dedupe_fuzzy_idx') IS NOT NULL
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'duplicate_review.match_reasons (text[], not null) with its check; no row without a reason',
       CASE WHEN EXISTS (SELECT 1 FROM cols WHERE relname = 'duplicate_review' AND attname = 'match_reasons' AND type = 'text[]' AND attnotnull)
             AND EXISTS (SELECT 1 FROM cons WHERE conname = 'duplicate_review_match_reasons_check')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'a customer pair is kept once, ordered, and resolved with a reason',
       CASE WHEN (SELECT count(*) FROM cons WHERE conname IN ('customer_duplicate_review_pair_once', 'customer_duplicate_review_order_check',
                                                           'customer_duplicate_review_resolved_check')) = 3
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dedupe_result ties a lender answer to its case and lender, and is append-only',
       CASE WHEN (SELECT count(*) FROM cons WHERE conname IN ('dedupe_result_subject_check', 'dedupe_result_match_check')) = 2
             AND EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'dedupe_result' AND t.tgname = 'dedupe_result_append_only')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app may read, add and edit customer reviews, read and add dedupe results, and delete neither',
       CASE WHEN (SELECT count(*) FROM tbl) < 2 THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.customer_duplicate_review', 'SELECT,INSERT,UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.customer_duplicate_review', 'DELETE')
             AND has_table_privilege('dsa_app', 'app.dedupe_result', 'SELECT,INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.dedupe_result', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.dedupe_result', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END, '';
