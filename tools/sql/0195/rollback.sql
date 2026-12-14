-- Roll back migration 0195 (calling lists). WRITES. Run inside the one-transaction wrapper.
-- Refuses while any calling list exists, so no number or outcome (including "do not call") is lost. Removes the two role grants and the
-- two tables; the catalogue rows stay. Then re-run 0190 to restore the previous Small DSA starter function. Idempotent.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('app.calling_list') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM app.calling_list) THEN
      RAISE EXCEPTION 'calling_list has rows; rollback 0195 refused';
    END IF;
  END IF;
END $$;

DELETE FROM app.role_permission p
 USING app.role r, (VALUES
    ('ROLE-ORG-OWNER', 'calling_list.manage'),
    ('ROLE-SALES-EXEC', 'calling_list.work')
  ) AS g(role_code, permission_code)
 WHERE r.tenant_id = p.tenant_id AND r.id = p.role_id AND r.code = g.role_code AND p.permission_code = g.permission_code;

DROP TABLE IF EXISTS app.calling_list_entry;
DROP TABLE IF EXISTS app.calling_list;

COMMIT;
