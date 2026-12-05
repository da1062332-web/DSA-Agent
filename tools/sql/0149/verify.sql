-- Verify migration 0149 (import of a DSA's existing data, F-02). Read-only. Every row is PASS or FAIL, never an error.
--
-- Rules carried from 0140-0148: to_regclass(...) IS NOT NULL rather than ::regclass; columns and triggers read from the catalogue;
-- grants read from pg_class.relacl through aclexplode, never information_schema.role_table_grants.
SET search_path = app, extensions, public;

SELECT 'constraint: import_batch accepts the four new targets and still the three old ones' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'import_batch' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%OPENING_PAYABLE%'
                            AND pg_get_constraintdef(con.oid) LIKE '%CONNECTOR%'
                            AND pg_get_constraintdef(con.oid) LIKE '%''APPLICATION''%'
                            AND pg_get_constraintdef(con.oid) LIKE '%''LENDER_CASE''%'
                            AND pg_get_constraintdef(con.oid) LIKE '%LENDER_CASE_STATUS%'
                            AND pg_get_constraintdef(con.oid) LIKE '%''LEAD''%'
                            AND pg_get_constraintdef(con.oid) LIKE '%''CUSTOMER''%')
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraint: exactly one target_entity CHECK on import_batch',
       CASE WHEN (SELECT count(*) FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                   JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                   WHERE ns.nspname = 'app' AND rel.relname = 'import_batch' AND con.contype = 'c'
                     AND pg_get_constraintdef(con.oid) LIKE '%target_entity%') = 1
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'table: import_record_link exists',
       CASE WHEN to_regclass('app.import_record_link') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: every import_record_link column is present',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'import_record_link'
                     AND column_name IN ('id', 'tenant_id', 'batch_id', 'entity', 'record_id', 'source_key',
                                         'record_lock_version', 'created_at', 'created_by')) = 9
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'unique: one link per DSA key per entity, so the same file twice imports nothing',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'app' AND tablename = 'import_record_link'
                          AND indexdef LIKE '%UNIQUE%(tenant_id, entity, source_key)%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: import_record_link has RLS enabled and forced',
       CASE WHEN EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'import_record_link'
                            AND c.relrowsecurity AND c.relforcerowsecurity)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'policy: import_record_link tenant_isolation',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'import_record_link'
                          AND policyname = 'tenant_isolation')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may read and insert links, never update or delete them',
       CASE WHEN (SELECT count(*) FILTER (WHERE a.privilege_type IN ('SELECT', 'INSERT'))
                    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
                         aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                   WHERE n.nspname = 'app' AND c.relname = 'import_record_link' AND r.rolname = 'dsa_app') = 2
             AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
                                  aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                             WHERE n.nspname = 'app' AND c.relname = 'import_record_link' AND r.rolname = 'dsa_app'
                               AND a.privilege_type IN ('UPDATE', 'DELETE'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app still holds no DELETE on the tables undo removes from',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
                                  aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
                             WHERE n.nspname = 'app' AND r.rolname = 'dsa_app' AND a.privilege_type = 'DELETE'
                               AND c.relname IN ('connector', 'loan_application', 'application_party',
                                                 'application_status_history', 'lender_case',
                                                 'lender_case_status_history', 'commission_payable',
                                                 'commission_calculation'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: undo_import_record is SECURITY DEFINER with a pinned search_path',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'undo_import_record' AND p.prosecdef
                            AND array_to_string(p.proconfig, ',') LIKE '%search_path=app, pg_temp%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: undo_import_record is not executable by PUBLIC',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'undo_import_record')
             AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
                                  aclexplode(p.proacl) a
                             WHERE n.nspname = 'app' AND p.proname = 'undo_import_record' AND a.grantee = 0)
            THEN 'PASS' ELSE 'FAIL' END

-- application_party has carried 0072's application_party_remove_only since 0072; 0164 drops 0149's application_party_append_only_import
-- from it and makes 0072's guard the import-aware one. Either state lets undo, and only undo, delete a party.
UNION ALL SELECT 'triggers: the three history tables are guarded by an import-aware trigger',
       CASE WHEN (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
                   ('application_status_history_append_only_import', 'lender_case_status_history_append_only_import')) = 2
             AND (EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'application_party_append_only_import')
                  OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                              WHERE n.nspname = 'app' AND p.proname = 'application_party_remove_only'
                                AND p.prosrc LIKE '%app.import_undo_record%'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'triggers: the old unconditional guards are gone, so no table carries two',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
                   ('application_party_append_only', 'application_status_history_append_only',
                    'lender_case_status_history_append_only'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permission: import.undo exists',
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'import.undo') THEN 'PASS' ELSE 'FAIL' END
;
