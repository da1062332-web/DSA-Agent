-- Verify migration 0144 (post-sanction tracking, task P4-10). Read-only. Every row is PASS or FAIL, never an error.
--
-- This script is run twice and under two different roles: once BEFORE the apply, to decide whether there is anything
-- to do, and once after, through a read-only connection, to confirm there was. Three rules follow, each learned from
-- a bug in 0140/0141 and each guarded by rehearsal-0144.spec.ts:
--   * a relation is named with to_regclass(...) IS NOT NULL, never 'app.x'::regclass, which RAISES when it is absent;
--   * a new column is read through the catalogue or to_jsonb(t) ->> 'col', never by name, because the whole statement
--     is parsed before it runs and an unknown name fails even inside a CASE branch that would not be taken;
--   * grants are read from pg_class.relacl through aclexplode, never information_schema.role_table_grants, which is
--     filtered to the querying role and hides them from the read-only account.
SET search_path = app, extensions, public;

SELECT 'table: sanction_condition exists' AS check_name,
       CASE WHEN to_regclass('app.sanction_condition') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result
UNION ALL SELECT 'table: otc_pdd_item exists',
       CASE WHEN to_regclass('app.otc_pdd_item') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'table: sanction_offer exists',
       CASE WHEN to_regclass('app.sanction_offer') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'columns: sanction carries the mandate and e-sign state',
       CASE WHEN (SELECT count(*) FROM information_schema.columns
                   WHERE table_schema = 'app' AND table_name = 'sanction'
                     AND column_name IN ('mandate_status', 'mandate_reference', 'esign_status', 'esign_completed_at')
                 ) = 4 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'column: sanction.conditions is left as it was',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'sanction'
                            AND column_name = 'conditions' AND data_type = 'ARRAY')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: mandate_status admits NOT_REQUIRED',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conname = 'sanction_mandate_status_check'
                            AND pg_get_constraintdef(oid) LIKE '%NOT_REQUIRED%')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'constraint: esign_status admits SIGNED and DECLINED',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conname = 'sanction_esign_status_check'
                            AND pg_get_constraintdef(oid) LIKE '%SIGNED%'
                            AND pg_get_constraintdef(oid) LIKE '%DECLINED%')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 'constraint: a signed agreement carries its completion time',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sanction_esign_completed_check')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: one offer per sanction',
       CASE WHEN EXISTS (
              SELECT 1 FROM pg_constraint con
              JOIN pg_class rel ON rel.oid = con.conrelid
              WHERE rel.relname = 'sanction_offer' AND con.contype = 'u'
                AND pg_get_constraintdef(con.oid) LIKE '%sanction_id%'
                AND pg_get_constraintdef(con.oid) NOT LIKE '%id)%, %')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: an open condition has no met_at, a closed one has both',
       CASE WHEN (SELECT count(*) FROM pg_constraint con
                   JOIN pg_class rel ON rel.oid = con.conrelid
                   WHERE rel.relname = 'sanction_condition' AND con.contype = 'c'
                     AND pg_get_constraintdef(con.oid) LIKE '%met_at%') = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'check: no stored OVERDUE status, so overdue stays derived',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_constraint con
                              JOIN pg_class rel ON rel.oid = con.conrelid
                              WHERE rel.relname IN ('sanction_condition', 'otc_pdd_item')
                                AND pg_get_constraintdef(con.oid) LIKE '%OVERDUE%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'index: the overdue sweep reads only open, dated rows',
       CASE WHEN (SELECT count(*) FROM pg_indexes
                   WHERE schemaname = 'app'
                     AND indexname IN ('sanction_condition_due_idx', 'otc_pdd_item_due_idx')
                     AND indexdef LIKE '%WHERE%') = 2 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: enabled and forced on all three tables',
       CASE WHEN (SELECT count(*) FROM pg_class c
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app'
                     AND c.relname IN ('sanction_condition', 'otc_pdd_item', 'sanction_offer')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 3 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: tenant_isolation policy on all three tables',
       CASE WHEN (SELECT count(*) FROM pg_policies
                   WHERE schemaname = 'app' AND policyname = 'tenant_isolation'
                     AND tablename IN ('sanction_condition', 'otc_pdd_item', 'sanction_offer')) = 3
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may read and write all three, and delete none',
       CASE WHEN (SELECT count(*) FROM pg_class c
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                   CROSS JOIN LATERAL aclexplode(c.relacl) a
                   JOIN pg_roles r ON r.oid = a.grantee
                   WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                     AND c.relname IN ('sanction_condition', 'otc_pdd_item', 'sanction_offer')
                     AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE')) = 9
             AND NOT EXISTS (SELECT 1 FROM pg_class c
                              JOIN pg_namespace n ON n.oid = c.relnamespace
                              CROSS JOIN LATERAL aclexplode(c.relacl) a
                              JOIN pg_roles r ON r.oid = a.grantee
                              WHERE n.nspname = 'app' AND r.rolname = 'dsa_app'
                                AND c.relname IN ('sanction_condition', 'otc_pdd_item', 'sanction_offer')
                                AND a.privilege_type = 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'triggers: updated_at is maintained on all three tables',
       CASE WHEN (SELECT count(*) FROM pg_trigger
                   WHERE tgname IN ('sanction_condition_touch', 'otc_pdd_item_touch', 'sanction_offer_touch')) = 3
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'fk: every new table is tenant-scoped back to its sanction',
       CASE WHEN (SELECT count(*) FROM pg_constraint con
                   JOIN pg_class rel ON rel.oid = con.conrelid
                   JOIN pg_class ref ON ref.oid = con.confrelid
                   WHERE con.contype = 'f' AND ref.relname = 'sanction'
                     AND rel.relname IN ('sanction_condition', 'otc_pdd_item', 'sanction_offer')
                     AND pg_get_constraintdef(con.oid) LIKE '%tenant_id%') = 3
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'data: no sanction row was given a mandate or e-sign state other than the default',
       CASE WHEN to_regclass('app.sanction') IS NULL
              OR NOT EXISTS (
                   SELECT 1 FROM sanction s
                   WHERE (to_jsonb(s) ->> 'mandate_status') IS DISTINCT FROM 'NOT_STARTED'
                      OR (to_jsonb(s) ->> 'esign_status') IS DISTINCT FROM 'NOT_STARTED')
            THEN 'PASS' ELSE 'FAIL' END
;
