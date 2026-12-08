-- Verify migration 0181 (application.hold for managers, TC-WF3-010). Read-only. Every row is PASS or FAIL, never an error.
-- Run with: npm run apply:hosted -w @dsa/tools -- 0181 (dry run; the wrapper sets the search_path too).
SET search_path = app, extensions, public;

SELECT 'permission: application.hold is in the catalogue' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'application.hold')
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grant: every tenant manager role (ROLE-TEAM-MGR, ROLE-BRANCH-MGR, ROLE-ORG-OWNER) holds application.hold',
       CASE WHEN EXISTS (SELECT 1 FROM app.role r WHERE r.code IN ('ROLE-TEAM-MGR', 'ROLE-BRANCH-MGR', 'ROLE-ORG-OWNER'))
             AND NOT EXISTS (
               SELECT 1 FROM app.role r
                WHERE r.code IN ('ROLE-TEAM-MGR', 'ROLE-BRANCH-MGR', 'ROLE-ORG-OWNER')
                  AND NOT EXISTS (SELECT 1 FROM app.role_permission rp
                                   WHERE rp.role_id = r.id AND rp.tenant_id = r.tenant_id
                                     AND rp.permission_code = 'application.hold'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: no RM role holds application.hold (the RM may still hold application.update, but not the hold)',
       CASE WHEN NOT EXISTS (
               SELECT 1 FROM app.role_permission rp
                 JOIN app.role r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
                WHERE rp.permission_code = 'application.hold' AND r.code = 'ROLE-RM')
            THEN 'PASS' ELSE 'FAIL' END
;
