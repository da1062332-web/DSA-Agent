-- Roll back migration 0139 (grant repairs from the manual test report of 2026-12-02). Owner: Prathamesh.
-- WRITES. Run inside the one-transaction wrapper, after a snapshot, and only with the application version that does not write tenant.timezone.
--
-- Removes the column grant and the role grants 0139 added. CAUTION: a grant that already existed before 0139 (from M-034 or M-085 on a tenant that
-- existed then) cannot be told apart from one 0139 added, so this removes it too. Take the snapshot first and restore from it if in doubt.
-- Idempotent.
BEGIN;
SET search_path = app, extensions, public;

REVOKE UPDATE (timezone) ON tenant FROM dsa_app;

DELETE FROM app.role_permission p
 USING app.role r, (VALUES
    ('ROLE-TENANT-ADMIN', 'complaint.create'), ('ROLE-TENANT-ADMIN', 'complaint.read'), ('ROLE-TENANT-ADMIN', 'complaint.manage'),
    ('ROLE-ORG-OWNER', 'complaint.create'), ('ROLE-ORG-OWNER', 'complaint.read'), ('ROLE-ORG-OWNER', 'complaint.manage'),
    ('ROLE-BRANCH-MGR', 'complaint.create'), ('ROLE-BRANCH-MGR', 'complaint.read'), ('ROLE-BRANCH-MGR', 'complaint.manage'),
    ('ROLE-TEAM-MGR', 'complaint.create'), ('ROLE-TEAM-MGR', 'complaint.read'), ('ROLE-TEAM-MGR', 'complaint.manage'),
    ('ROLE-COMPLIANCE', 'complaint.create'), ('ROLE-COMPLIANCE', 'complaint.read'), ('ROLE-COMPLIANCE', 'complaint.manage'),
    ('ROLE-RM', 'complaint.create'), ('ROLE-RM', 'complaint.read'),
    ('ROLE-SALES-EXEC', 'complaint.create'), ('ROLE-SALES-EXEC', 'complaint.read'),
    ('ROLE-ORG-OWNER', 'lead.reopen'), ('ROLE-BRANCH-MGR', 'lead.reopen'), ('ROLE-TEAM-MGR', 'lead.reopen')
  ) AS g(role_code, permission_code)
 WHERE r.tenant_id = p.tenant_id AND r.id = p.role_id AND r.code = g.role_code AND p.permission_code = g.permission_code;

COMMIT;
