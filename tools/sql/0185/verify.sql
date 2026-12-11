-- Verify migration 0185 (audit.export_evidence for Compliance, O-02). Read-only. Every row is PASS or FAIL, never an error.
-- Run with: npm run apply:hosted -w @dsa/tools -- 0185 (dry run; the wrapper sets the search_path too).
SET search_path = app, extensions, public;

SELECT 'permission: audit.export_evidence is in the catalogue' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'audit.export_evidence')
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grant: every ROLE-COMPLIANCE holds audit.export_evidence',
       CASE WHEN EXISTS (SELECT 1 FROM app.role r WHERE r.code = 'ROLE-COMPLIANCE')
             AND NOT EXISTS (
               SELECT 1 FROM app.role r
                WHERE r.code = 'ROLE-COMPLIANCE'
                  AND NOT EXISTS (SELECT 1 FROM app.role_permission rp
                                   WHERE rp.role_id = r.id AND rp.tenant_id = r.tenant_id
                                     AND rp.permission_code = 'audit.export_evidence'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'scope: no role other than Compliance, Auditor, Owner or Tenant Admin holds audit.export_evidence',
       CASE WHEN NOT EXISTS (
               SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
                WHERE rp.permission_code = 'audit.export_evidence'
                  AND r.code NOT IN ('ROLE-COMPLIANCE', 'ROLE-AUDITOR', 'ROLE-ORG-OWNER', 'ROLE-TENANT-ADMIN',
                                     'COMPLIANCE', 'AUDITOR', 'ORG_OWNER', 'TENANT_ADMIN'))
            THEN 'PASS' ELSE 'FAIL' END;
-- Verify 20261001000185: the function exists, is SECURITY DEFINER, and dsa_app may run it. Read-only.
SELECT 'PASS: platform_bind_owner_account exists and is SECURITY DEFINER' AS result
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname = 'platform_bind_owner_account' AND p.prosecdef
UNION ALL
SELECT 'PASS: dsa_app can execute it'
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'app' AND p.proname = 'platform_bind_owner_account'
   AND has_function_privilege('dsa_app', p.oid, 'EXECUTE');
