-- Rollback migration 0167. It cannot tell a grant 0167 added from one M-033 or a person made earlier, so it removes only the pairs that
-- the snapshot taken before the apply (dsa_backup.role_permission_pre_m167) does not hold, and refuses without that snapshot.
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('dsa_backup.role_permission_pre_m167') IS NULL THEN
    RAISE EXCEPTION 'Refusing to roll back 0167: snapshot dsa_backup.role_permission_pre_m167 is missing.';
  END IF;
END $$;

DELETE FROM app.role_permission p
 USING app.role r
 WHERE r.id = p.role_id
   AND (r.code, p.permission_code) IN (VALUES
     ('ROLE-ORG-OWNER', 'export.run'),
     ('ROLE-TENANT-ADMIN', 'export.run'),
     ('ROLE-FINANCE-EXEC', 'export.run'))
   AND NOT EXISTS (SELECT 1 FROM dsa_backup.role_permission_pre_m167 s
                    WHERE s.tenant_id = p.tenant_id AND s.role_id = p.role_id AND s.permission_code = p.permission_code);
