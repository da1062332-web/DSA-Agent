-- Verify migration 0170 (connector access for the relationship manager, finance and compliance). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'permissions: connector.read_all is in the catalogue' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'connector.read_all') THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grants: every non-platform tenant role of these codes holds its connector permissions',
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
           ('ROLE-RM', 'connector.read'),
           ('ROLE-FINANCE-EXEC', 'connector.read'),
           ('ROLE-FINANCE-EXEC', 'connector.bank_change_approve'),
           ('ROLE-COMPLIANCE', 'connector.read'),
           ('ROLE-COMPLIANCE', 'connector.read_all'))
         SELECT 1
           FROM app.role r
           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
           JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p
                             WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'unchanged: the tenant administrator and branch manager still hold no connector.bank_change_approve',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.role r JOIN app.role_permission p ON p.role_id = r.id AND p.tenant_id = r.tenant_id
          WHERE r.code IN ('ROLE-TENANT-ADMIN', 'ROLE-BRANCH-MGR') AND p.permission_code = 'connector.bank_change_approve'
       ) THEN 'PASS' ELSE 'FAIL' END;
