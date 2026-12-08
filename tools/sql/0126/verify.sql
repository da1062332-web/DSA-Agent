-- Verify migration 0126 (task F-03: a task may link to a lender, for the lender agreement expiry reminders). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply; answerable by a low-privilege role on a database without the migration.
SET search_path = app, extensions, public;

SELECT 'constraint: task.linked_type accepts LENDER' AS check_name,
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint k
          WHERE k.conrelid = to_regclass('app.task') AND k.contype = 'c' AND k.conname = 'task_linked_type_check'
            AND pg_get_constraintdef(k.oid) LIKE '%''LENDER''%'
       ) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraint: task.linked_type still accepts the three record kinds',
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint k
          WHERE k.conrelid = to_regclass('app.task') AND k.contype = 'c' AND k.conname = 'task_linked_type_check'
            AND pg_get_constraintdef(k.oid) LIKE '%''LEAD''%'
            AND pg_get_constraintdef(k.oid) LIKE '%''LOAN_APPLICATION''%'
            AND pg_get_constraintdef(k.oid) LIKE '%''LENDER_CASE''%'
       ) THEN 'PASS' ELSE 'FAIL' END;
