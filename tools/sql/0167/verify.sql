-- Verify migration 0167 (export.run for the DSA owner, the tenant administrator and finance). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'grants: every non-platform tenant role of these codes holds export.run' AS check_name,
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
           ('ROLE-ORG-OWNER', 'export.run'),
           ('ROLE-TENANT-ADMIN', 'export.run'),
           ('ROLE-FINANCE-EXEC', 'export.run'))
         SELECT 1
           FROM app.role r
           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
           JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p
                             WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'permissions: the code export.run exists',
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'export.run') THEN 'PASS' ELSE 'FAIL' END;
