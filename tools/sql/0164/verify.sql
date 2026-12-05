-- Verify migration 0164 (correction to 0149: undo-aware party guard). Read-only. Every row is PASS or FAIL, never an error.
SET search_path = app, extensions, public;

SELECT 'triggers: application_party carries exactly one guard, 0072''s remove-only one' AS check_name,
       CASE WHEN (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname = 'application_party' AND NOT t.tgisinternal
                     AND t.tgname IN ('application_party_remove_only', 'application_party_append_only',
                                      'application_party_append_only_import')) = 1
             AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'application_party_remove_only' AND NOT tgisinternal)
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'function: the party guard lets only undo_import_record delete, and still refuses other changes',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'application_party_remove_only'
                            AND p.prosrc LIKE '%app.import_undo_record%'
                            AND p.prosrc LIKE '%can only be marked removed, once%'
                            AND p.prosrc LIKE '%rows are never deleted%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'triggers: the two status-history tables keep the import-aware append-only guard',
       CASE WHEN (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
                   ('application_status_history_append_only_import', 'lender_case_status_history_append_only_import')) = 2
            THEN 'PASS' ELSE 'FAIL' END
;
