-- Rollback migration 0175. It cannot tell a grant 0175 added from one an earlier migration or a person made, so it removes only the pairs
-- that the snapshot taken before the apply (dsa_backup.role_permission_pre_m175) does not hold, and refuses without that snapshot.
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('dsa_backup.role_permission_pre_m175') IS NULL THEN
    RAISE EXCEPTION 'Refusing to roll back 0175: snapshot dsa_backup.role_permission_pre_m175 is missing.';
  END IF;
END $$;

DELETE FROM app.role_permission p
 USING app.role r
 WHERE r.id = p.role_id
   AND (r.code, p.permission_code) IN (VALUES
    ('ROLE-ORG-OWNER', 'consent.record'),
    ('ROLE-LOAN-OPS', 'consent.record'),
    ('ROLE-LOAN-OPS', 'customer.read'),
    ('ROLE-BRANCH-MGR', 'consent.record'))
   AND NOT EXISTS (SELECT 1 FROM dsa_backup.role_permission_pre_m175 s
                    WHERE s.tenant_id = p.tenant_id AND s.role_id = p.role_id AND s.permission_code = p.permission_code);
