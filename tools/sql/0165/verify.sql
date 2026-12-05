-- Verify migration 0165 (import.run for the DSA owner and the tenant administrator). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'grants: every non-platform tenant role of these codes holds import.run' AS check_name,
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
           ('ROLE-ORG-OWNER', 'import.run'),
           ('ROLE-TENANT-ADMIN', 'import.run'))
         SELECT 1
           FROM app.role r
           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
           JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p
                             WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grants: import.undo is still the DSA owner''s alone',
       CASE WHEN NOT EXISTS (SELECT 1 FROM app.role_permission p JOIN app.role r ON r.id = p.role_id
                              WHERE p.permission_code = 'import.undo' AND r.code <> 'ROLE-ORG-OWNER')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permissions: the code import.run exists',
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'import.run') THEN 'PASS' ELSE 'FAIL' END;
