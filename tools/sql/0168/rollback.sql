-- Roll back migration 0168 (renumbered from 0165; automation grants for DSA owner and Tenant admin; manual test round R11, DEF-R11-03).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- Removes the role grants 0168 added. CAUTION: a grant that already existed before 0168 (from M-041 on a tenant that existed then) cannot be
-- told apart from one 0168 added, so this removes it too. Take the snapshot first and restore from it if in doubt. Idempotent.
BEGIN;
SET search_path = app, extensions, public;

DELETE FROM app.role_permission p
 USING app.role r, (VALUES
    ('ROLE-ORG-OWNER', 'automation.read'), ('ROLE-ORG-OWNER', 'automation.author'), ('ROLE-ORG-OWNER', 'automation.approve'),
    ('ROLE-ORG-OWNER', 'automation.execute'), ('ROLE-ORG-OWNER', 'automation.operator'),
    ('ROLE-TENANT-ADMIN', 'automation.read'), ('ROLE-TENANT-ADMIN', 'automation.author'), ('ROLE-TENANT-ADMIN', 'automation.approve'),
    ('ROLE-TENANT-ADMIN', 'automation.execute'), ('ROLE-TENANT-ADMIN', 'automation.operator')
  ) AS g(role_code, permission_code)
 WHERE r.tenant_id = p.tenant_id AND r.id = p.role_id AND r.code = g.role_code AND p.permission_code = g.permission_code;

COMMIT;
