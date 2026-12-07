-- Verify migration 0169 (a consent record can be a connector's consent to its own KYC check). Read-only. Every row is PASS or FAIL,
-- never an error: to_regclass and the catalogue, not ::regclass, so a database without the table reports FAIL.
SET search_path = app, extensions, public;

SELECT 'column: consent_record.connector_id exists' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'consent_record' AND column_name = 'connector_id')
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraint: consent_record accepts LEAD, CUSTOMER and CONNECTOR subjects',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'consent_record'
                            AND con.conname = 'consent_record_subject_type_check'
                            AND pg_get_constraintdef(con.oid) LIKE '%''LEAD''%'
                            AND pg_get_constraintdef(con.oid) LIKE '%''CUSTOMER''%'
                            AND pg_get_constraintdef(con.oid) LIKE '%''CONNECTOR''%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'foreign key: a connector consent names a connector of the same tenant',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'consent_record' AND con.contype = 'f'
                            AND con.conname = 'consent_record_connector_fk'
                            AND pg_get_constraintdef(con.oid) LIKE '%(tenant_id, connector_id)%connector(tenant_id, id)%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: a CONNECTOR consent is its own connector''s, and for VERIFICATION_CHECK only',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'consent_record'
                            AND con.conname = 'consent_record_connector_subject_check'
                            AND pg_get_constraintdef(con.oid) LIKE '%subject_id = connector_id%'
                            AND pg_get_constraintdef(con.oid) LIKE '%VERIFICATION_CHECK%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'guards: consent_record stays withdraw-only and undeletable',
       CASE WHEN (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname = 'consent_record' AND NOT t.tgisinternal
                     AND t.tgname IN ('consent_record_guard', 'consent_record_no_delete')) = 2
            THEN 'PASS' ELSE 'FAIL' END
;
