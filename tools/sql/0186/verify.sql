-- Verify migration 0186 (task soft delete). Read-only. Expect every row PASS after the apply and FAIL before it.
-- Answerable by a low-privilege role: catalogue reads only.
SET search_path = app, extensions, public;

SELECT 'column: task.deleted_at, timestamptz, nullable' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'task' AND column_name = 'deleted_at'
                            AND data_type = 'timestamp with time zone' AND is_nullable = 'YES')
       THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'column: task.deleted_by, text, nullable',
       CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'task' AND column_name = 'deleted_by'
                            AND data_type = 'text' AND is_nullable = 'YES')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'check: task_deleted_pair_check (deleted_at and deleted_by together)',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                          WHERE conrelid = to_regclass('app.task') AND conname = 'task_deleted_pair_check')
       THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'index: task_live_idx (live tasks only)',
       CASE WHEN to_regclass('app.task_live_idx') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: dsa_app still has no DELETE on task',
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
                              WHERE c.oid = to_regclass('app.task') AND a.privilege_type = 'DELETE'
                                AND a.grantee = (SELECT oid FROM pg_roles WHERE rolname = 'dsa_app'))
       THEN 'PASS' ELSE 'FAIL' END;
