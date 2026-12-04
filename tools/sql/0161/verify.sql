-- Verify migration 0161 (message.send for the sending roles; manual test re-test 7 of 2026-12-03, DEF-22). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply: before it, the grants row is FAIL wherever a tenant lacks a grant.
-- Every check is answerable, without error, by a low-privilege role on a database that does not have the migration yet (see the header of
-- tools/apply-hosted-migration.ts).
SET search_path = app, extensions, public;

SELECT 'grants: every non-platform tenant role of these codes holds message.send' AS check_name,
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
           ('ROLE-ORG-OWNER', 'message.send'), ('ROLE-TENANT-ADMIN', 'message.send'), ('ROLE-BRANCH-MGR', 'message.send'),
           ('ROLE-TEAM-MGR', 'message.send'), ('ROLE-RM', 'message.send'), ('ROLE-SALES-EXEC', 'message.send'),
           ('ROLE-LOAN-OPS', 'message.send'))
         SELECT 1
           FROM app.role r
           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
           JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p
                             WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'permissions: the code message.send exists',
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'message.send') THEN 'PASS' ELSE 'FAIL' END;
-- Verify migration 0161 (lead qualification income, TC-WF3-003 and TC-WF3-013). Read-only. Every row is PASS or FAIL, never an
-- error.
--
-- Run twice and under two different roles: once BEFORE the apply and once after, through a read-only connection.
-- Rules, as in 0146: a relation is named with to_regclass(...), and a new column is read through the catalogue, never by name,
-- because the whole statement is parsed before it runs.
SET search_path = app, extensions, public;

SELECT 'table: lead exists' AS check_name,
       CASE WHEN to_regclass('app.lead') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'column: lead.qual_monthly_income is present, numeric(18,2), nullable',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'lead'
                            AND column_name = 'qual_monthly_income'
                            AND data_type = 'numeric' AND numeric_precision = 18 AND numeric_scale = 2
                            AND is_nullable = 'YES')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'constraint: qual_monthly_income is never negative',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con
                          JOIN pg_class rel ON rel.oid = con.conrelid
                          WHERE rel.relname = 'lead' AND con.contype = 'c'
                            AND pg_get_constraintdef(con.oid) LIKE '%qual_monthly_income%'
                            AND pg_get_constraintdef(con.oid) LIKE '%>= 0%')
            THEN 'PASS' ELSE 'FAIL' END;
