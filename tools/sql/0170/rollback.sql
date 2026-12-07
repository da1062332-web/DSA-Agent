-- Rollback migration 0170. It cannot tell a grant 0170 added from one a person made earlier, so it removes only the pairs that the
-- snapshot taken before the apply (dsa_backup.role_permission_pre_m170) does not hold, and refuses without that snapshot. It then removes
-- the connector.read_all catalogue row only when no role holds it any more.
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('dsa_backup.role_permission_pre_m170') IS NULL THEN
    RAISE EXCEPTION 'Refusing to roll back 0170: snapshot dsa_backup.role_permission_pre_m170 is missing.';
  END IF;
END $$;

DELETE FROM app.role_permission p
 USING app.role r
 WHERE r.id = p.role_id
   AND (r.code, p.permission_code) IN (VALUES
     ('ROLE-RM', 'connector.read'),
     ('ROLE-FINANCE-EXEC', 'connector.read'),
     ('ROLE-FINANCE-EXEC', 'connector.bank_change_approve'),
     ('ROLE-COMPLIANCE', 'connector.read'),
     ('ROLE-COMPLIANCE', 'connector.read_all'))
   AND NOT EXISTS (SELECT 1 FROM dsa_backup.role_permission_pre_m170 s
                    WHERE s.tenant_id = p.tenant_id AND s.role_id = p.role_id AND s.permission_code = p.permission_code);

DELETE FROM app.permission
 WHERE code = 'connector.read_all'
   AND NOT EXISTS (SELECT 1 FROM app.role_permission WHERE permission_code = 'connector.read_all');
