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
