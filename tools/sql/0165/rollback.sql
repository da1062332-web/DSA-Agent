-- Rollback migration 0165. It cannot tell a grant 0165 added from one M-033 or a person made earlier, so it removes only the pairs that
-- the snapshot taken before the apply (dsa_backup.role_permission_pre_m165) does not hold, and refuses without that snapshot.
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('dsa_backup.role_permission_pre_m165') IS NULL THEN
    RAISE EXCEPTION 'Refusing to roll back 0165: snapshot dsa_backup.role_permission_pre_m165 is missing.';
  END IF;
END $$;

DELETE FROM app.role_permission p
 USING app.role r
 WHERE r.id = p.role_id
   AND (r.code, p.permission_code) IN (VALUES
     ('ROLE-ORG-OWNER', 'import.run'),
     ('ROLE-TENANT-ADMIN', 'import.run'))
   AND NOT EXISTS (SELECT 1 FROM dsa_backup.role_permission_pre_m165 s
                    WHERE s.tenant_id = p.tenant_id AND s.role_id = p.role_id AND s.permission_code = p.permission_code);
