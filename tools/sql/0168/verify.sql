-- Verify migration 0168 (renumbered from 0165; automation grants for DSA owner and Tenant admin; manual test round R11, DEF-R11-03). Read-only.
-- Expect every row to return PASS. Before the apply, the grants row is FAIL wherever a tenant lacks a grant.
SET search_path = app, extensions, public;

SELECT 'grants: every non-platform DSA owner and Tenant admin role holds the five automation codes' AS check_name,
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
           ('ROLE-ORG-OWNER', 'automation.read'), ('ROLE-ORG-OWNER', 'automation.author'), ('ROLE-ORG-OWNER', 'automation.approve'),
           ('ROLE-ORG-OWNER', 'automation.execute'), ('ROLE-ORG-OWNER', 'automation.operator'),
           ('ROLE-TENANT-ADMIN', 'automation.read'), ('ROLE-TENANT-ADMIN', 'automation.author'), ('ROLE-TENANT-ADMIN', 'automation.approve'),
           ('ROLE-TENANT-ADMIN', 'automation.execute'), ('ROLE-TENANT-ADMIN', 'automation.operator'))
         SELECT 1
           FROM app.role r
           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
           JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p
                             WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'permissions: the five automation codes exist',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN
         ('automation.read', 'automation.author', 'automation.approve', 'automation.execute', 'automation.operator')) = 5
       THEN 'PASS' ELSE 'FAIL' END;
