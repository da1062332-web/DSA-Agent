-- Verify migration 0183 (merge ROLE-TENANT-ADMIN into ROLE-ORG-OWNER named "Owner"). Read-only. Every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'no customer tenant keeps ROLE-TENANT-ADMIN' AS check_name,
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.role r
         JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
         WHERE r.code = 'ROLE-TENANT-ADMIN'
       ) THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'no assignment points at ROLE-TENANT-ADMIN in a customer tenant',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.user_role_assignment a
         JOIN app.role r ON r.tenant_id = a.tenant_id AND r.id = a.role_id
         JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
         WHERE r.code = 'ROLE-TENANT-ADMIN'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'every customer tenant ROLE-ORG-OWNER is named Owner',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.role r
         JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
         WHERE r.code = 'ROLE-ORG-OWNER' AND r.name <> 'Owner'
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'every customer tenant with roles has ROLE-ORG-OWNER',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.tenant t
         WHERE t.tenant_type <> 'PLATFORM'
           AND EXISTS (SELECT 1 FROM app.role r WHERE r.tenant_id = t.id)
           AND NOT EXISTS (SELECT 1 FROM app.role r WHERE r.tenant_id = t.id AND r.code = 'ROLE-ORG-OWNER')
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'every customer tenant Owner role holds core admin and owner permissions',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.role r
         JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
         CROSS JOIN (VALUES ('user.manage'), ('config.manage'), ('role.manage'), ('audit.read'),
                            ('integration.dlq_manage'), ('api.manage'), ('webhook.manage')) AS p(code)
         JOIN app.permission perm ON perm.code = p.code
         WHERE r.code = 'ROLE-ORG-OWNER'
           AND NOT EXISTS (
             SELECT 1 FROM app.role_permission rp
             WHERE rp.tenant_id = r.tenant_id AND rp.role_id = r.id AND rp.permission_code = p.code
           )
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'no user holds duplicate open ROLE-ORG-OWNER assignments',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM app.user_role_assignment a
         JOIN app.role r ON r.tenant_id = a.tenant_id AND r.id = a.role_id
         WHERE r.code = 'ROLE-ORG-OWNER'
           AND NOT isempty(a.effective_range) AND upper_inf(a.effective_range)
         GROUP BY a.tenant_id, a.user_id, a.role_id
         HAVING count(*) > 1
       ) THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'platform_provision_tenant creates ROLE-ORG-OWNER named Owner',
       CASE WHEN to_regprocedure('app.platform_provision_tenant(text, text, text, text, text, text, text, text)') IS NOT NULL
             AND pg_get_functiondef(to_regprocedure('app.platform_provision_tenant(text, text, text, text, text, text, text, text)')) LIKE '%''ROLE-ORG-OWNER'', ''Owner''%'
             AND pg_get_functiondef(to_regprocedure('app.platform_provision_tenant(text, text, text, text, text, text, text, text)')) NOT LIKE '%ROLE-TENANT-ADMIN%'
            THEN 'PASS' ELSE 'FAIL' END
;
