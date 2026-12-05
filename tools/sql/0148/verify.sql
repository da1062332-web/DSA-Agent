-- Verify migration 0148 (tax on partner payouts, F-01). Read-only. Every row is PASS or FAIL, never an error.
--
-- Run before the apply and after it, through a read-only connection. The rules carried from 0140-0146:
--   * a relation is named with to_regclass(...) IS NOT NULL, never 'app.x'::regclass, which RAISES when it is absent;
--   * a column is read through the catalogue, never by name;
--   * grants are read from pg_class.relacl through aclexplode, never information_schema.role_table_grants.
-- The seeded setting rows are not checked here: they are tenant rows behind RLS, which a read-only role may not see.
SET search_path = app, extensions, public;

SELECT 'table: connector_tax_profile exists' AS check_name,
       CASE WHEN to_regclass('app.connector_tax_profile') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'table: payout_tax_line exists',
       CASE WHEN to_regclass('app.payout_tax_line') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: every tax profile column is present',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'connector_tax_profile'
                     AND column_name IN ('id', 'tenant_id', 'connector_id', 'gst_registered', 'pan_operative',
                                         'ldc_rate_bps', 'ldc_valid_from', 'ldc_valid_to', 'lock_version')
                 ) = 9 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: every tax line column is present',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'payout_tax_line'
                     AND column_name IN ('id', 'tenant_id', 'payable_id', 'payout_id', 'payout_line_id',
                                         'connector_id', 'gross', 'gst_rate_bps', 'gst_amount', 'tds_rate_bps',
                                         'tds_basis', 'tds_amount', 'net', 'financial_year', 'quarter',
                                         'pan_masked', 'party_name', 'status', 'paid_on', 'reversed_at',
                                         'lock_version')
                 ) = 21 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: net = gross + GST - TDS, so a stored line always adds up',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'payout_tax_line' AND con.conname = 'payout_tax_line_net_adds_up')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: a lower-deduction certificate is its rate and both dates, or nothing',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'connector_tax_profile'
                            AND con.conname = 'connector_tax_profile_ldc_complete')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: only a paid or reversed line carries a payment date',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'payout_tax_line' AND con.conname = 'payout_tax_line_paid_on_check')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: the TDS basis is one of the four',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'payout_tax_line' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%LOWER_DEDUCTION%'
                            AND pg_get_constraintdef(con.oid) LIKE '%BELOW_THRESHOLD%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: one tax profile per partner, one tax line per payout line',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'connector_tax_profile' AND con.contype = 'u'
                            AND pg_get_constraintdef(con.oid) LIKE '%connector_id%')
             AND EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'payout_tax_line' AND con.contype = 'u'
                            AND pg_get_constraintdef(con.oid) LIKE '%payout_line_id%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'fk: a tax line is tenant-scoped to its payable, payout and payout line',
       CASE WHEN (SELECT count(*) FROM pg_constraint con
                   JOIN pg_class rel ON rel.oid = con.conrelid
                   JOIN pg_class ref ON ref.oid = con.confrelid
                   WHERE con.contype = 'f' AND rel.relname = 'payout_tax_line'
                     AND ref.relname IN ('commission_payable', 'payout_request', 'payout_line')
                     AND pg_get_constraintdef(con.oid) LIKE '%tenant_id%') = 3
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: enabled and forced on both tables',
       CASE WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('connector_tax_profile', 'payout_tax_line')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: the tenant isolation policy is on both tables',
       CASE WHEN (SELECT count(*) FROM pg_policies
                   WHERE schemaname = 'app' AND tablename IN ('connector_tax_profile', 'payout_tax_line')
                     AND policyname = 'tenant_isolation') = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may read, insert and update both tables',
       CASE WHEN (SELECT count(*) FROM pg_class c
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                   CROSS JOIN LATERAL aclexplode(c.relacl) a
                   JOIN pg_roles r ON r.oid = a.grantee
                   WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                     AND c.relname IN ('connector_tax_profile', 'payout_tax_line')
                     AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE')) = 6
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app cannot delete a tax line the register reports',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c
                              JOIN pg_namespace n ON n.oid = c.relnamespace
                              CROSS JOIN LATERAL aclexplode(c.relacl) a
                              JOIN pg_roles r ON r.oid = a.grantee
                              WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                                AND c.relname IN ('connector_tax_profile', 'payout_tax_line')
                                AND a.privilege_type = 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: lock_version and updated_at are maintained on both tables',
       CASE WHEN (SELECT count(*) FROM pg_trigger
                   WHERE tgname IN ('connector_tax_profile_touch', 'payout_tax_line_touch')) = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'index: the threshold read and the register read are indexed',
       CASE WHEN (SELECT count(*) FROM pg_indexes
                   WHERE schemaname = 'app'
                     AND indexname IN ('payout_tax_line_partner_year_idx', 'payout_tax_line_paid_on_idx')) = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'scope: 0148 added no tax column to commission_payable or payout_line',
       CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'app' AND table_name IN ('commission_payable', 'payout_line')
                                AND column_name IN ('tds_amount', 'gst_amount', 'net'))
            THEN 'PASS' ELSE 'FAIL' END
;
