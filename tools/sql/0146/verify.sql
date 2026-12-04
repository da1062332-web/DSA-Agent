-- Verify migration 0146 (per-lender statement mapping, task P2-02). Read-only. Every row is PASS or FAIL, never an
-- error.
--
-- Run twice and under two different roles: once BEFORE the apply and once after, through a read-only connection.
-- The three rules below each come from a bug in 0140/0141 and are held by rehearsal-0146.spec.ts:
--   * a relation is named with to_regclass(...) IS NOT NULL, never 'app.x'::regclass, which RAISES when it is absent;
--   * a new column is read through the catalogue, never by name, because the whole statement is parsed before it
--     runs and an unknown name fails even inside a CASE branch that would not be taken;
--   * grants are read from pg_class.relacl through aclexplode, never information_schema.role_table_grants, which is
--     filtered to the querying role and hides them from the read-only account.
SET search_path = app, extensions, public;

SELECT 'table: lender_statement_mapping exists' AS check_name,
       CASE WHEN to_regclass('app.lender_statement_mapping') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'columns: every mapping column is present',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'lender_statement_mapping'
                     AND column_name IN ('id', 'tenant_id', 'lender_id', 'column_map', 'date_format',
                                         'negative_notation', 'has_header_row', 'sheet_name', 'version',
                                         'last_import_at', 'lock_version')
                 ) = 11 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'column: column_map is jsonb, so a map is data and not a string',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'lender_statement_mapping'
                            AND column_name = 'column_map' AND data_type = 'jsonb' AND is_nullable = 'NO')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: the date format is one of the four stated, never sniffed',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lender_statement_mapping' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%DD-MM-YYYY%'
                            AND pg_get_constraintdef(con.oid) LIKE '%DD-MMM-YYYY%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: a reversal is written either with a minus or in brackets',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lender_statement_mapping' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%MINUS%'
                            AND pg_get_constraintdef(con.oid) LIKE '%BRACKETS%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: a mapping version starts at one and only climbs',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lender_statement_mapping' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%version%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: one mapping per lender per tenant',
       CASE WHEN EXISTS (
              SELECT 1 FROM pg_constraint con
              JOIN pg_class rel ON rel.oid = con.conrelid
              WHERE rel.relname = 'lender_statement_mapping' AND con.contype = 'u'
                AND pg_get_constraintdef(con.oid) LIKE '%lender_id%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'fk: a mapping is tenant-scoped back to its lender',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_class ref ON ref.oid = con.confrelid
                          WHERE con.contype = 'f' AND rel.relname = 'lender_statement_mapping'
                            AND ref.relname = 'lender'
                            AND pg_get_constraintdef(con.oid) LIKE '%tenant_id%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: enabled and forced on lender_statement_mapping',
       CASE WHEN EXISTS (SELECT 1 FROM pg_class c
                          JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'lender_statement_mapping'
                            AND c.relrowsecurity AND c.relforcerowsecurity)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: the tenant isolation policy is in place',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                          WHERE schemaname = 'app' AND tablename = 'lender_statement_mapping'
                            AND policyname = 'tenant_isolation')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may read, insert and update',
       CASE WHEN (SELECT count(*) FROM pg_class c
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                   CROSS JOIN LATERAL aclexplode(c.relacl) a
                   JOIN pg_roles r ON r.oid = a.grantee
                   WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                     AND c.relname = 'lender_statement_mapping'
                     AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE')) = 3
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app cannot delete a mapping an imported statement still cites',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c
                              JOIN pg_namespace n ON n.oid = c.relnamespace
                              CROSS JOIN LATERAL aclexplode(c.relacl) a
                              JOIN pg_roles r ON r.oid = a.grantee
                              WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                                AND c.relname = 'lender_statement_mapping' AND a.privilege_type = 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: updated_at is maintained',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lender_statement_mapping_touch')
            THEN 'PASS' ELSE 'FAIL' END

-- The unpaid half of P2-02 depends on a classification that migration 0049 already declared and no code ever
-- produced. These two checks state that dependency, and state that it was met by using the value rather than by
-- adding another one beside it.
UNION ALL SELECT 'dependency: MISSING_REMITTANCE is still an allowed exception classification',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'reconciliation_exception' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%MISSING_REMITTANCE%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'restraint: no second value was added for what MISSING_REMITTANCE already means',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_constraint con
                              JOIN pg_class rel ON rel.oid = con.conrelid
                              WHERE rel.relname = 'reconciliation_exception'
                                AND pg_get_constraintdef(con.oid) LIKE '%UNPAID%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'scope: 0146 left the statement tables exactly as they were',
       CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'app'
                                AND table_name IN ('lender_statement', 'lender_statement_line')
                                AND column_name IN ('mapping_id', 'mapping_version'))
            THEN 'PASS' ELSE 'FAIL' END
;
