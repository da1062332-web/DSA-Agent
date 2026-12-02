-- Verify migration 0139 (grant repairs from the manual test report of 2026-12-02). Read-only.
-- Expect every row to return PASS. Run before and after the hosted apply. Every check is answerable, without error, by a low-privilege role on a
-- database that does not have the migration yet (see the header of tools/apply-hosted-migration.ts).
SET search_path = app, extensions, public;

SELECT 'grants: dsa_app may update the tenant time zone (that column only)' AS check_name,
       CASE WHEN has_column_privilege('dsa_app', 'app.tenant', 'timezone', 'UPDATE')
             AND NOT has_column_privilege('dsa_app', 'app.tenant', 'status', 'UPDATE')
             AND NOT has_column_privilege('dsa_app', 'app.tenant', 'tenant_type', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.tenant', 'DELETE')
       THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grants: every non-platform tenant role of these codes holds its complaint and lead-reopen permissions',
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
           ('ROLE-TENANT-ADMIN', 'complaint.create'), ('ROLE-TENANT-ADMIN', 'complaint.read'), ('ROLE-TENANT-ADMIN', 'complaint.manage'),
           ('ROLE-ORG-OWNER', 'complaint.create'), ('ROLE-ORG-OWNER', 'complaint.read'), ('ROLE-ORG-OWNER', 'complaint.manage'),
           ('ROLE-BRANCH-MGR', 'complaint.create'), ('ROLE-BRANCH-MGR', 'complaint.read'), ('ROLE-BRANCH-MGR', 'complaint.manage'),
           ('ROLE-TEAM-MGR', 'complaint.create'), ('ROLE-TEAM-MGR', 'complaint.read'), ('ROLE-TEAM-MGR', 'complaint.manage'),
           ('ROLE-COMPLIANCE', 'complaint.create'), ('ROLE-COMPLIANCE', 'complaint.read'), ('ROLE-COMPLIANCE', 'complaint.manage'),
           ('ROLE-RM', 'complaint.create'), ('ROLE-RM', 'complaint.read'),
           ('ROLE-SALES-EXEC', 'complaint.create'), ('ROLE-SALES-EXEC', 'complaint.read'),
           ('ROLE-ORG-OWNER', 'lead.reopen'), ('ROLE-BRANCH-MGR', 'lead.reopen'), ('ROLE-TEAM-MGR', 'lead.reopen'))
         SELECT 1
           FROM app.role r
           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
           JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p
                             WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permissions: the four codes exist (complaint.create, complaint.read, complaint.manage, lead.reopen)',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('complaint.create', 'complaint.read', 'complaint.manage', 'lead.reopen')) = 4
       THEN 'PASS' ELSE 'FAIL' END;
