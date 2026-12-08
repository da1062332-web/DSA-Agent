-- Verify migration 0175 (consent.record for the owner, loan operations and the branch manager; customer.read for loan operations).
-- Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'grants: every non-platform tenant role of these codes holds its permissions' AS check_name,
       CASE WHEN NOT EXISTS (
         WITH wanted(role_code, permission_code) AS (VALUES
    ('ROLE-ORG-OWNER', 'consent.record'),
    ('ROLE-LOAN-OPS', 'consent.record'),
    ('ROLE-LOAN-OPS', 'customer.read'),
    ('ROLE-BRANCH-MGR', 'consent.record'))
         SELECT 1
           FROM app.role r
           JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
           JOIN wanted w ON w.role_code = r.code
          WHERE NOT EXISTS (SELECT 1 FROM app.role_permission p
                             WHERE p.tenant_id = r.tenant_id AND p.role_id = r.id AND p.permission_code = w.permission_code)
       ) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'permissions: the codes consent.record and customer.read exist',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('consent.record', 'customer.read')) = 2
            THEN 'PASS' ELSE 'FAIL' END;
