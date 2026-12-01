-- Verify migration 0116 (telecaller routing by language and pincode, task P3-01). Read-only. Each row is PASS or FAIL; a missing
-- object is a FAIL row, never an error, so the script also runs before the apply (then every row FAILs).
WITH cols AS (
  SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname IN ('lead', 'work_queue') AND a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND c.relname IN ('lead', 'work_queue', 'activity') AND k.contype = 'c'
)
SELECT 'lead.preferred_language is a nullable text column' AS "check",
       CASE WHEN EXISTS (SELECT 1 FROM cols WHERE relname = 'lead' AND attname = 'preferred_language'
                          AND type = 'text' AND NOT attnotnull) THEN 'PASS' ELSE 'FAIL' END AS result, '' AS detail
UNION ALL SELECT 'lead.preferred_language is limited to the language codes',
       CASE WHEN EXISTS (SELECT 1 FROM cons WHERE conname = 'lead_preferred_language_check' AND def LIKE '%MR%')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'work_queue.languages and pincode_prefixes are NOT NULL text[]',
       CASE WHEN (SELECT count(*) FROM cols WHERE relname = 'work_queue' AND attname IN ('languages', 'pincode_prefixes')
                   AND type = 'text[]' AND attnotnull) = 2 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'work_queue language, prefix and prefix-needs-language checks exist',
       CASE WHEN (SELECT count(*) FROM cons WHERE conname IN ('work_queue_languages_check', 'work_queue_pincode_prefixes_check',
                                                               'work_queue_prefix_needs_language_check')) = 3
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'activity.outcome_code allows INTERESTED and still allows CALLBACK_REQUESTED',
       CASE WHEN EXISTS (SELECT 1 FROM cons WHERE conname = 'activity_outcome_code_check'
                          AND def LIKE '%''INTERESTED''%' AND def LIKE '%CALLBACK_REQUESTED%' AND def LIKE '%NOT_INTERESTED%')
            THEN 'PASS' ELSE 'FAIL' END,
       coalesce((SELECT def FROM cons WHERE conname = 'activity_outcome_code_check'), 'missing')
UNION ALL SELECT 'a CALL activity still needs an outcome',
       CASE WHEN EXISTS (SELECT 1 FROM cons WHERE relname = 'activity' AND def LIKE '%kind <> ''CALL''%')
            THEN 'PASS' ELSE 'FAIL' END, '';
