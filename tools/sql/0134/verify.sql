-- Verify migration 0134 (extracted fields and the INFECTED scan status on document versions, task P4-07). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply. Every check is answerable, without error, by a low-privilege role on
-- a database that does not have the migration yet: new columns are read through information_schema, never named directly (see the header of
-- tools/apply-hosted-migration.ts).
SET search_path = app, extensions, public;

SELECT 'column: document_version has extracted (jsonb) and extracted_at (timestamptz), both nullable' AS check_name,
       CASE WHEN (
         SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'document_version' AND is_nullable = 'YES'
           AND ((column_name = 'extracted' AND data_type = 'jsonb') OR (column_name = 'extracted_at' AND data_type = 'timestamp with time zone'))
       ) = 2 THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraints: extracted is masked-only, set with its time, and only on a CLEAN version',
       CASE WHEN (
         SELECT count(*) FROM pg_constraint
         WHERE conrelid = to_regclass('app.document_version')
           AND conname IN ('document_version_extracted_check', 'document_version_extracted_pair_check', 'document_version_extracted_clean_check')
       ) = 3 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: the extracted check refuses long digit runs, PAN-shaped and Aadhaar-shaped text',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint
         WHERE conrelid = to_regclass('app.document_version') AND conname = 'document_version_extracted_check'
           AND pg_get_constraintdef(oid) LIKE '%[0-9]{9,}%' AND pg_get_constraintdef(oid) LIKE '%[A-Z]{5}[0-9]{4}[A-Z]%'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: scan_status accepts INFECTED and still PENDING, CLEAN, QUARANTINED',
       CASE WHEN (
         SELECT count(*) FROM pg_constraint
         WHERE conrelid = to_regclass('app.document_version') AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%scan_status%'
           AND pg_get_constraintdef(oid) LIKE '%INFECTED%' AND pg_get_constraintdef(oid) LIKE '%PENDING%'
           AND pg_get_constraintdef(oid) LIKE '%CLEAN%' AND pg_get_constraintdef(oid) LIKE '%QUARANTINED%'
       ) = 1 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: the content guard lets the object key move only when a held file becomes CLEAN',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'app' AND p.proname = 'document_version_content_guard'
           AND pg_get_functiondef(p.oid) LIKE '%QUARANTINED%INFECTED%' AND pg_get_functiondef(p.oid) LIKE '%object_key%'
           AND pg_get_functiondef(p.oid) LIKE '%extracted_at%'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: the content guard is still attached to document_version',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('app.document_version') AND tgname = 'document_version_content_guard' AND NOT tgisinternal
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'nothing lost: no version is stored with an extraction while it is not CLEAN',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'document_version' AND column_name = 'extracted'
       ) THEN 'PASS'
       WHEN (SELECT count(*) FROM app.document_version WHERE to_jsonb(document_version) ->> 'extracted' IS NOT NULL AND scan_status <> 'CLEAN') = 0
       THEN 'PASS' ELSE 'FAIL' END;
