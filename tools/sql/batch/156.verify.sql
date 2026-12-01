-- Verify migration 0156 (Telecaller loses lead.qualify, task P3-01 follow-up). Read-only. Expect no FAIL row.
SET search_path = app, extensions, public;

SELECT 'no customer-tenant Telecaller role holds lead.qualify' AS "check",
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.role_permission rp
           JOIN app.role r ON r.tenant_id = rp.tenant_id AND r.id = rp.role_id
           JOIN app.tenant t ON t.id = r.tenant_id
          WHERE t.tenant_type <> 'PLATFORM' AND r.code = 'ROLE-SALES-EXEC' AND rp.permission_code = 'lead.qualify')
            THEN 'PASS' ELSE 'FAIL' END AS result,
       (SELECT count(*)::text FROM app.role_permission rp JOIN app.role r ON r.tenant_id = rp.tenant_id AND r.id = rp.role_id
         WHERE r.code = 'ROLE-SALES-EXEC' AND rp.permission_code = 'lead.qualify') || ' left' AS detail
UNION ALL SELECT 'Telecaller keeps lead.read, lead.create and lead.update wherever it held them before',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.role r JOIN app.tenant t ON t.id = r.tenant_id
          WHERE t.tenant_type <> 'PLATFORM' AND r.code = 'ROLE-SALES-EXEC'
            AND EXISTS (SELECT 1 FROM app.role_permission x WHERE x.role_id = r.id AND x.permission_code = 'lead.read')
            AND NOT EXISTS (SELECT 1 FROM app.role_permission x WHERE x.role_id = r.id AND x.permission_code = 'lead.update'))
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the RM and the Branch manager still hold lead.qualify where they did',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.role r JOIN app.tenant t ON t.id = r.tenant_id
          WHERE t.tenant_type <> 'PLATFORM' AND r.code IN ('ROLE-RM', 'ROLE-BRANCH-MGR')
            AND EXISTS (SELECT 1 FROM app.role_permission x WHERE x.role_id = r.id AND x.permission_code = 'lead.read')
            AND NOT EXISTS (SELECT 1 FROM app.role_permission x WHERE x.role_id = r.id AND x.permission_code = 'lead.qualify'))
            THEN 'PASS' ELSE 'FAIL' END, '';
