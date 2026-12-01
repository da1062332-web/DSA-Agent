-- Verify migration 0136 (the fraud and risk check, task P4-16). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply. Every check is answerable, without error, by a low-privilege role on
-- a database that does not have the migration yet: relations come from to_regclass, columns through information_schema, grants through aclexplode
-- (see the header of tools/apply-hosted-migration.ts).
SET search_path = app, extensions, public;

SELECT 'table: negative_list exists' AS check_name,
       CASE WHEN to_regclass('app.negative_list') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'table: fraud_check exists',
       CASE WHEN to_regclass('app.fraud_check') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: the negative list holds a keyed hash and a masked hint, never the value',
       CASE WHEN (
         SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'negative_list'
           AND column_name IN ('kind', 'match_key', 'display_hint', 'reason', 'source', 'active', 'deactivated_at', 'deactivated_by', 'deactivated_reason', 'lock_version')
       ) = 10 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: the check holds the band, the hits, the vendor result, the hold and the override',
       CASE WHEN (
         SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name = 'fraud_check'
           AND column_name IN ('application_id', 'customer_id', 'trigger', 'status', 'band', 'internal_band', 'vendor_status', 'vendor_provider', 'vendor_band',
                               'vendor_reference', 'hits', 'signature', 'hold_applied', 'suppressed_by_check_id', 'checked_at', 'override_reason',
                               'overridden_by', 'overridden_at', 'lock_version')
       ) = 19 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: no raw PAN, mobile or e-mail column exists on either table',
       CASE WHEN to_regclass('app.negative_list') IS NOT NULL AND to_regclass('app.fraud_check') IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'app' AND table_name IN ('negative_list', 'fraud_check')
           AND column_name ~* '^(pan|mobile|email|phone|aadhaar|dob|value|raw)'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: row-level security is on and the tenant_isolation policy exists on both tables',
       CASE WHEN to_regclass('app.negative_list') IS NOT NULL AND to_regclass('app.fraud_check') IS NOT NULL
             AND (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN (to_regclass('app.negative_list'), to_regclass('app.fraud_check')))
             AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'app' AND tablename IN ('negative_list', 'fraud_check') AND policyname = 'tenant_isolation') = 2
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraints: a vendor that did not answer is never a pass, the band is the worst of the two, only a HIGH check is overridden or held',
       CASE WHEN to_regclass('app.fraud_check') IS NOT NULL AND (
         SELECT count(*) FROM pg_constraint k
         WHERE k.conrelid = to_regclass('app.fraud_check') AND k.contype = 'c'
           AND k.conname IN ('fraud_check_error_is_not_a_pass', 'fraud_check_band_is_the_worst', 'fraud_check_override_only_high', 'fraud_check_hold_only_high',
                             'fraud_check_override_complete', 'fraud_check_vendor_band_only_when_ok', 'fraud_check_vendor_error_matches_status')
       ) = 7 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraints: the negative list refuses a hint shaped like a PAN or a long digit run, and keeps one row per key',
       CASE WHEN to_regclass('app.negative_list') IS NOT NULL
             AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('app.negative_list') AND k.contype = 'c'
                          AND pg_get_constraintdef(k.oid) LIKE '%display_hint%' AND pg_get_constraintdef(k.oid) LIKE '%[0-9]{9,}%')
             AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('app.negative_list') AND k.contype = 'u'
                          AND pg_get_constraintdef(k.oid) LIKE '%kind%match_key%')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'foreign keys: a check belongs to an application and a customer of the same tenant',
       CASE WHEN to_regclass('app.fraud_check') IS NOT NULL
             AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('app.fraud_check') AND k.contype = 'f' AND k.confrelid = to_regclass('app.loan_application'))
             AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('app.fraud_check') AND k.contype = 'f' AND k.confrelid = to_regclass('app.customer'))
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'triggers: a check takes only an override and nothing is deleted',
       CASE WHEN (SELECT count(*) FROM pg_trigger WHERE tgname IN ('fraud_check_guard', 'fraud_check_touch', 'fraud_check_no_delete', 'negative_list_touch', 'negative_list_no_delete') AND NOT tgisinternal) = 5
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app reads, inserts and updates both tables and cannot delete',
       CASE WHEN to_regclass('app.negative_list') IS NULL OR to_regclass('app.fraud_check') IS NULL THEN 'FAIL' ELSE (
         SELECT CASE WHEN count(*) FILTER (WHERE a.privilege_type = 'SELECT') = 2
                      AND count(*) FILTER (WHERE a.privilege_type = 'INSERT') = 2
                      AND count(*) FILTER (WHERE a.privilege_type = 'UPDATE') = 2
                      AND count(*) FILTER (WHERE a.privilege_type NOT IN ('SELECT', 'INSERT', 'UPDATE')) = 0
                     THEN 'PASS' ELSE 'FAIL' END
           FROM pg_class c
           CROSS JOIN LATERAL aclexplode(c.relacl) a
           JOIN pg_roles r ON r.oid = a.grantee
          WHERE c.oid IN (to_regclass('app.negative_list'), to_regclass('app.fraud_check')) AND r.rolname = 'dsa_app'
       ) END

UNION ALL SELECT 'indexes: the 30-day look-back is indexed',
       CASE WHEN to_regclass('app.loan_application_customer_created_idx') IS NOT NULL
             AND to_regclass('app.customer_address_live_pincode_idx') IS NOT NULL
             AND to_regclass('app.fraud_check_application_idx') IS NOT NULL
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permissions: fraud.read and fraud.override exist',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('fraud.read', 'fraud.override')) = 2 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: fraud.read is held by Loan operations, Compliance and the owner; fraud.override by the owner and Compliance only (every non-platform tenant)',
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
           ('ROLE-LOAN-OPS', 'fraud.read'), ('ROLE-COMPLIANCE', 'fraud.read'), ('ROLE-ORG-OWNER', 'fraud.read'),
           ('ROLE-ORG-OWNER', 'fraud.override'), ('ROLE-COMPLIANCE', 'fraud.override')),
         roles AS (SELECT r.tenant_id, r.id, r.code FROM app.role r JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
                    WHERE r.code IN ('ROLE-LOAN-OPS', 'ROLE-COMPLIANCE', 'ROLE-ORG-OWNER'))
         SELECT 1 FROM roles r JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
         UNION ALL
         SELECT 1 FROM app.role_permission p JOIN app.role r ON r.tenant_id = p.tenant_id AND r.id = p.role_id
          WHERE p.permission_code IN ('fraud.read', 'fraud.override')
            AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.role_code = r.code AND w.permission_code = p.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END;
