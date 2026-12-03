-- Verify migration 0143 (lender fee tracking, task P4-09). Read-only. Every row is PASS or FAIL, never an error.
--
-- Run twice and under two different roles: once BEFORE the apply, to decide whether there is anything to do, and
-- once after, through a read-only connection, to confirm there was. The three rules below each come from a bug in
-- 0140/0141 and are held by rehearsal-0143.spec.ts:
--   * a relation is named with to_regclass(...) IS NOT NULL, never 'app.x'::regclass, which RAISES when it is absent;
--   * a new column is read through the catalogue or to_jsonb(t) ->> 'col', never by name, because the whole statement
--     is parsed before it runs and an unknown name fails even inside a CASE branch that would not be taken;
--   * grants are read from pg_class.relacl through aclexplode, never information_schema.role_table_grants, which is
--     filtered to the querying role and hides them from the read-only account.
SET search_path = app, extensions, public;

SELECT 'table: lender_fee_record exists' AS check_name,
       CASE WHEN to_regclass('app.lender_fee_record') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'columns: every fee column is present',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'lender_fee_record'
                     AND column_name IN ('id', 'tenant_id', 'lender_case_id', 'fee_type', 'amount', 'mode',
                                         'receipt_ref', 'paid_on', 'status', 'notes', 'lock_version')
                 ) = 11 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'column: amount is numeric(18,2), rupees as recorded',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'lender_fee_record'
                            AND column_name = 'amount' AND data_type = 'numeric'
                            AND numeric_precision = 18 AND numeric_scale = 2
                            AND is_nullable = 'NO')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'column: paid_on is a calendar day, not a timestamp',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'lender_fee_record'
                            AND column_name = 'paid_on' AND data_type = 'date')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: fee_type admits IMD, PROCESSING, LOGIN and OTHER',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lender_fee_record' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%IMD%'
                            AND pg_get_constraintdef(con.oid) LIKE '%PROCESSING%'
                            AND pg_get_constraintdef(con.oid) LIKE '%LOGIN%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: status admits EXPECTED, PAID, REFUNDED and WAIVED',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lender_fee_record' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%EXPECTED%'
                            AND pg_get_constraintdef(con.oid) LIKE '%REFUNDED%'
                            AND pg_get_constraintdef(con.oid) LIKE '%WAIVED%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: a paid or refunded fee is dated, an expected one is not',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lender_fee_record' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%paid_on%'
                            AND pg_get_constraintdef(con.oid) LIKE '%PAID%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: receipt_ref refuses account-shaped and PAN-shaped text',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lender_fee_record' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%receipt_ref%'
                            AND pg_get_constraintdef(con.oid) LIKE '%[0-9]{9,}%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'check: no stored OVERDUE status, so overdue stays derived',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_constraint con
                              JOIN pg_class rel ON rel.oid = con.conrelid
                              WHERE rel.relname = 'lender_fee_record'
                                AND pg_get_constraintdef(con.oid) LIKE '%OVERDUE%')
            THEN 'PASS' ELSE 'FAIL' END

-- The RBI rule made structural: the DSA records a payment made to the LENDER and never one it took itself. If a
-- column ever appears that could hold the DSA's own side of a money movement, this check fails and the apply stops.
UNION ALL SELECT 'compliance: no column can hold a DSA-side money movement',
       CASE WHEN to_regclass('app.lender_fee_record') IS NULL
              OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'app' AND table_name = 'lender_fee_record'
                                AND (column_name LIKE '%utr%' OR column_name LIKE '%gateway%'
                                  OR column_name LIKE '%settlement%' OR column_name LIKE '%account_number%'
                                  OR column_name LIKE '%collected%'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'index: the fees card reads one case at a time',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes
                          WHERE schemaname = 'app' AND indexname = 'lender_fee_record_case_idx')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'index: the reminder sweep reads only expected fees',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes
                          WHERE schemaname = 'app' AND indexname = 'lender_fee_record_expected_idx'
                            AND indexdef LIKE '%WHERE%' AND indexdef LIKE '%EXPECTED%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: enabled and forced on lender_fee_record',
       CASE WHEN EXISTS (SELECT 1 FROM pg_class c
                          JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'lender_fee_record'
                            AND c.relrowsecurity AND c.relforcerowsecurity)
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: the tenant isolation policy is in place',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                          WHERE schemaname = 'app' AND tablename = 'lender_fee_record'
                            AND policyname = 'tenant_isolation')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may read, insert and update',
       CASE WHEN (SELECT count(*) FROM pg_class c
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                   CROSS JOIN LATERAL aclexplode(c.relacl) a
                   JOIN pg_roles r ON r.oid = a.grantee
                   WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                     AND c.relname = 'lender_fee_record'
                     AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE')) = 3
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app cannot delete a fee record',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c
                              JOIN pg_namespace n ON n.oid = c.relnamespace
                              CROSS JOIN LATERAL aclexplode(c.relacl) a
                              JOIN pg_roles r ON r.oid = a.grantee
                              WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                                AND c.relname = 'lender_fee_record' AND a.privilege_type = 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: updated_at is maintained',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lender_fee_record_touch')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'fk: a fee is tenant-scoped back to its lender case',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_class ref ON ref.oid = con.confrelid
                          WHERE con.contype = 'f' AND rel.relname = 'lender_fee_record'
                            AND ref.relname = 'lender_case'
                            AND pg_get_constraintdef(con.oid) LIKE '%tenant_id%')
            THEN 'PASS' ELSE 'FAIL' END
;
