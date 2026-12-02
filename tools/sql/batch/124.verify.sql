-- Verify migration 0124 (P4-12 internal support desk). Owner: Dipanshu.
-- Read-only. Each row is PASS or FAIL; expect no FAIL row after the apply (and FAIL rows before it).
SET search_path = app, extensions, public;

SELECT 'support_ticket and support_sla_setting exist' AS "check",
       CASE WHEN to_regclass('app.support_ticket') IS NOT NULL AND to_regclass('app.support_sla_setting') IS NOT NULL
            THEN 'PASS' ELSE 'FAIL' END AS result,
       '' AS detail
UNION ALL SELECT 'the reference, resolution and closed checks exist on support_ticket',
       CASE WHEN (SELECT count(*) FROM pg_constraint
                   WHERE conrelid = to_regclass('app.support_ticket')
                     AND conname IN ('support_ticket_reference_check', 'support_ticket_resolution_check',
                                     'support_ticket_closed_check')) = 3
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'row-level security is enabled and forced on both new tables',
       CASE WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'app' AND c.relname IN ('support_ticket', 'support_sla_setting')
                     AND c.relrowsecurity AND c.relforcerowsecurity) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the tenant_isolation policy exists on both new tables',
       CASE WHEN (SELECT count(*) FROM pg_policies
                   WHERE schemaname = 'app' AND tablename IN ('support_ticket', 'support_sla_setting')
                     AND policyname = 'tenant_isolation') = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'dsa_app may read, add and change tickets but never delete one',
       CASE WHEN to_regclass('app.support_ticket') IS NULL THEN 'FAIL'
            WHEN has_table_privilege('dsa_app', 'app.support_ticket', 'SELECT')
             AND has_table_privilege('dsa_app', 'app.support_ticket', 'INSERT')
             AND has_table_privilege('dsa_app', 'app.support_ticket', 'UPDATE')
             AND NOT has_table_privilege('dsa_app', 'app.support_ticket', 'DELETE')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'the two support_ticket permissions exist',
       CASE WHEN (SELECT count(*) FROM app.permission
                   WHERE code IN ('support_ticket.create', 'support_ticket.manage')) = 2
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'every customer tenant with a DSA owner role grants it support_ticket.manage',
       CASE WHEN NOT EXISTS (
              SELECT 1 FROM app.role r JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
               WHERE r.code = 'ROLE-ORG-OWNER'
                 AND NOT EXISTS (SELECT 1 FROM app.role_permission rp
                                  WHERE rp.tenant_id = r.tenant_id AND rp.role_id = r.id
                                    AND rp.permission_code = 'support_ticket.manage'))
             AND EXISTS (SELECT 1 FROM app.permission WHERE code = 'support_ticket.manage')
            THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL SELECT 'no RM role holds support_ticket.manage (reporters see only their own tickets)',
       CASE WHEN NOT EXISTS (
              SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.tenant_id = rp.tenant_id AND r.id = rp.role_id
               WHERE r.code = 'ROLE-RM' AND rp.permission_code = 'support_ticket.manage')
            THEN 'PASS' ELSE 'FAIL' END, '';
