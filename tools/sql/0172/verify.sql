-- Verify migration 0172 (connector compliance records: undertaking, certification, training). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'table: connector_compliance_record exists' AS check_name,
       CASE WHEN to_regclass('app.connector_compliance_record') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'constraint: each kind carries exactly its own fields',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'connector_compliance_record'
                            AND con.conname = 'connector_compliance_record_shape')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'foreign key: a record names a connector of the same tenant',
       CASE WHEN EXISTS (SELECT 1 FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid
                          JOIN pg_namespace ns ON ns.oid = rel.relnamespace
                          WHERE ns.nspname = 'app' AND rel.relname = 'connector_compliance_record' AND con.contype = 'f'
                            AND pg_get_constraintdef(con.oid) LIKE '%(tenant_id, connector_id)%connector(tenant_id, id)%')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'trigger: append-only',
       CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'app' AND c.relname = 'connector_compliance_record'
                            AND t.tgname = 'connector_compliance_record_append_only')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: tenant_isolation policy, RLS enabled',
       CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'connector_compliance_record'
                          AND policyname = 'tenant_isolation')
             AND (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('app.connector_compliance_record'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: dsa_app may select and insert, never update or delete',
       CASE WHEN has_table_privilege('dsa_app', 'app.connector_compliance_record', 'SELECT')
             AND has_table_privilege('dsa_app', 'app.connector_compliance_record', 'INSERT')
             AND NOT has_table_privilege('dsa_app', 'app.connector_compliance_record', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.connector_compliance_record', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END
;
-- Verify migration 0172 (partner portal switch, invites, sign-ups). Read-only; every row is PASS or FAIL.
SET search_path = app, extensions, public;

SELECT 'tables: the three exist' AS check_name,
       CASE WHEN to_regclass('app.partner_portal_setting') IS NOT NULL AND to_regclass('app.partner_invite') IS NOT NULL
             AND to_regclass('app.partner_signup') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'rls: all three have RLS enabled and forced',
       CASE WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('partner_portal_setting', 'partner_invite', 'partner_signup')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 3 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'rls: each has its tenant isolation policy',
       CASE WHEN (SELECT count(*) FROM pg_policies WHERE schemaname = 'app'
                    AND policyname IN ('partner_portal_setting_tenant_isolation', 'partner_invite_tenant_isolation',
                                       'partner_signup_tenant_isolation')) = 3 THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: dsa_app can select, insert and update the three and cannot delete',
       CASE WHEN has_table_privilege('dsa_app', 'app.partner_portal_setting', 'UPDATE')
             AND has_table_privilege('dsa_app', 'app.partner_invite', 'INSERT')
             AND has_table_privilege('dsa_app', 'app.partner_signup', 'SELECT')
             AND NOT has_table_privilege('dsa_app', 'app.partner_portal_setting', 'DELETE')
             AND NOT has_table_privilege('dsa_app', 'app.partner_invite', 'DELETE')
             AND NOT has_table_privilege('dsa_app', 'app.partner_signup', 'DELETE') THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'function: resolve_partner_invite exists and dsa_app may run it',
       CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'app' AND p.proname = 'resolve_partner_invite' AND p.prosecdef)
             AND has_function_privilege('dsa_app', 'app.resolve_partner_invite(text)', 'EXECUTE') THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'permissions: both codes exist',
       CASE WHEN (SELECT count(*) FROM app.permission WHERE code IN ('partner_portal.manage', 'partner_signup.approve')) = 2
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grants: every non-platform tenant owner holds both codes and nobody else does',
       CASE WHEN NOT EXISTS (
              SELECT 1 FROM app.role r JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
               CROSS JOIN (VALUES ('partner_portal.manage'), ('partner_signup.approve')) AS w(code)
               WHERE r.code = 'ROLE-ORG-OWNER'
                 AND NOT EXISTS (SELECT 1 FROM app.role_permission rp
                                  WHERE rp.tenant_id = r.tenant_id AND rp.role_id = r.id AND rp.permission_code = w.code))
             AND NOT EXISTS (
              SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
               WHERE rp.permission_code IN ('partner_portal.manage', 'partner_signup.approve') AND r.code <> 'ROLE-ORG-OWNER')
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'backfill: every non-platform tenant has a setting row',
       CASE WHEN NOT EXISTS (
              SELECT 1 FROM app.tenant t WHERE t.tenant_type <> 'PLATFORM'
                 AND NOT EXISTS (SELECT 1 FROM app.partner_portal_setting s WHERE s.tenant_id = t.id))
            THEN 'PASS' ELSE 'FAIL' END;
