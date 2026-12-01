-- Verify migration 0142 (attendance geo check-in, task P3-04). Read-only. Every row is PASS or FAIL, never an error.
--
-- This script is run twice and under two different roles: once BEFORE the apply, to decide whether there is anything
-- to do, and once after, through a read-only connection, to confirm there was. Three rules follow, each learned from
-- a bug in 0140/0141 and each guarded by rehearsal-0142.spec.ts:
--   * a relation is named with to_regclass(...) IS NOT NULL, never 'app.x'::regclass, which RAISES when it is absent;
--   * a new column is read through the catalogue or to_jsonb(t) ->> 'col', never by name, because the whole statement
--     is parsed before it runs and an unknown name fails even inside a CASE branch that would not be taken;
--   * grants are read from pg_class.relacl through aclexplode, never information_schema.role_table_grants, which is
--     filtered to the querying role and hides them from the read-only account.
--
-- 0142 grants nothing and creates no policy: attendance_record already carries RLS, FORCE RLS, its tenant policy and
-- its GRANT to dsa_app from migration 0052, and a new column inherits all four. The last three checks below confirm
-- that inheritance rather than a grant of this migration's own, so a regression in 0052 is still caught here.
SET search_path = app, extensions, public;

SELECT 'table: attendance_record exists' AS check_name,
       CASE WHEN to_regclass('app.attendance_record') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'columns: all four geo columns are present',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'attendance_record'
                     AND column_name IN ('latitude', 'longitude', 'accuracy_m', 'location_consent_at')
                 ) = 4 THEN 'PASS' ELSE 'FAIL' END

-- numeric, not double precision: an exact type means a coordinate read back is the coordinate stored.
UNION ALL SELECT 'column: latitude is numeric(9,6)',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'attendance_record'
                            AND column_name = 'latitude' AND data_type = 'numeric'
                            AND numeric_precision = 9 AND numeric_scale = 6)
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'column: longitude is numeric(9,6)',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'attendance_record'
                            AND column_name = 'longitude' AND data_type = 'numeric'
                            AND numeric_precision = 9 AND numeric_scale = 6)
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'column: accuracy_m is numeric(7,2)',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'attendance_record'
                            AND column_name = 'accuracy_m' AND data_type = 'numeric'
                            AND numeric_precision = 7 AND numeric_scale = 2)
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'column: location_consent_at is timestamptz',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'attendance_record'
                            AND column_name = 'location_consent_at'
                            AND data_type = 'timestamp with time zone')
            THEN 'PASS' ELSE 'FAIL' END

-- Every geo column is nullable: the rows that existed before this migration have no location and must stay valid.
UNION ALL SELECT 'columns: every geo column is nullable, so old rows stay valid',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'attendance_record'
                     AND column_name IN ('latitude', 'longitude', 'accuracy_m', 'location_consent_at')
                     AND is_nullable = 'YES'
                 ) = 4 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: latitude and longitude are stored as a pair',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conname = 'attendance_location_pair_check')
            THEN 'PASS' ELSE 'FAIL' END

-- The rule the whole task turns on, so it is checked by its definition and not merely by its name.
UNION ALL SELECT 'constraint: no coordinate without recorded consent',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conname = 'attendance_location_consent_check'
                            AND pg_get_constraintdef(oid) LIKE '%location_consent_at IS NOT NULL%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: coordinates are range-checked',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conname = 'attendance_location_range_check'
                            AND pg_get_constraintdef(oid) LIKE '%180%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: accuracy is positive and never stands alone',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conname = 'attendance_accuracy_check'
                            AND pg_get_constraintdef(oid) LIKE '%latitude IS NOT NULL%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'index: located check-ins are indexed, and only those',
       CASE WHEN EXISTS (SELECT 1 FROM pg_indexes
                          WHERE schemaname = 'app' AND indexname = 'attendance_located_idx'
                            AND indexdef LIKE '%latitude IS NOT NULL%')
            THEN 'PASS' ELSE 'FAIL' END

-- No stored consent flag: consent is the timestamp above and nothing else, so there is no boolean to drift from it.
UNION ALL SELECT 'no duplicate consent flag was added',
       CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                              WHERE table_schema = 'app' AND table_name = 'attendance_record'
                                AND column_name IN ('location_consent', 'has_location_consent'))
            THEN 'PASS' ELSE 'FAIL' END

-- Inherited from 0052, confirmed here because the new columns are only as safe as the table's own isolation.
UNION ALL SELECT 'inherited: attendance_record still forces row-level security',
       CASE WHEN EXISTS (SELECT 1 FROM pg_class
                          WHERE oid = to_regclass('app.attendance_record')
                            AND relrowsecurity AND relforcerowsecurity)
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'inherited: the tenant isolation policy is still in place',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                          WHERE schemaname = 'app' AND tablename = 'attendance_record'
                            AND policyname = 'attendance_tenant_isolation')
            THEN 'PASS' ELSE 'FAIL' END

-- relacl through aclexplode, never information_schema.role_table_grants: that view is filtered to the querying role
-- and reports nothing to the read-only account this script runs as after the apply.
UNION ALL SELECT 'inherited: dsa_app can still read and write attendance_record',
       CASE WHEN (SELECT count(DISTINCT a.privilege_type)
                    FROM pg_class c, aclexplode(c.relacl) a
                   WHERE c.oid = to_regclass('app.attendance_record')
                     AND pg_get_userbyid(a.grantee) = 'dsa_app'
                     AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE')
                 ) = 3 THEN 'PASS' ELSE 'FAIL' END

-- Deletion is not granted: an attendance record is corrected through correction_of, never removed.
UNION ALL SELECT 'inherited: dsa_app cannot delete an attendance record',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
                              WHERE c.oid = to_regclass('app.attendance_record')
                                AND pg_get_userbyid(a.grantee) = 'dsa_app'
                                AND a.privilege_type = 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END
;
