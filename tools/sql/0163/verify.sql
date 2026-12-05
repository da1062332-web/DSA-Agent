-- Verify migration 0163 (lead.qual_monthly_income; TC-WF3-003, DEF-25 of the regression test of 2026-12-04). Read-only.
-- Expect every row to return PASS. Before the apply the column rows are FAIL.
SET search_path = app, extensions, public;

WITH col AS (
  SELECT a.attname, format_type(a.atttypid, a.atttypmod) AS typ, a.attnotnull
    FROM pg_attribute a
   WHERE a.attrelid = to_regclass('app.lead') AND a.attname = 'qual_monthly_income' AND NOT a.attisdropped)
SELECT 'column: app.lead.qual_monthly_income exists as numeric(18,2), nullable' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM col WHERE typ = 'numeric(18,2)' AND NOT attnotnull) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'check: a CHECK on app.lead refuses a negative qual_monthly_income',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint c
          WHERE c.conrelid = to_regclass('app.lead') AND c.contype = 'c'
            AND pg_get_constraintdef(c.oid) ILIKE '%qual_monthly_income%>=%0%')
       THEN 'PASS' ELSE 'FAIL' END;
-- Verify migration 0163 (lead qualification income, TC-WF3-003 and TC-WF3-013). Read-only. Every row is PASS or FAIL, never an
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
