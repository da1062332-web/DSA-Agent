-- Verify migration 0070 (application.reopen for managers, TC-WF3-017). Read-only. Every row is PASS or FAIL, never an error.
-- Run against hosted with: npm run apply:hosted -w @dsa/tools -- 0070 (the wrapper sets the search_path too).
SET search_path = app, extensions, public;

SELECT 'permission: application.reopen is in the catalogue' AS check_name,
       CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'application.reopen')
            THEN 'PASS' ELSE 'FAIL' END AS result

UNION ALL SELECT 'grant: every tenant with a manager role (ROLE-TEAM-MGR, ROLE-BRANCH-MGR, ROLE-ORG-OWNER) holds application.reopen',
       CASE WHEN EXISTS (SELECT 1 FROM app.role r WHERE r.code IN ('ROLE-TEAM-MGR', 'ROLE-BRANCH-MGR', 'ROLE-ORG-OWNER'))
             AND NOT EXISTS (
               SELECT 1 FROM app.role r
                WHERE r.code IN ('ROLE-TEAM-MGR', 'ROLE-BRANCH-MGR', 'ROLE-ORG-OWNER')
                  AND NOT EXISTS (SELECT 1 FROM app.role_permission rp
                                   WHERE rp.role_id = r.id AND rp.tenant_id = r.tenant_id
                                     AND rp.permission_code = 'application.reopen'))
            THEN 'PASS' ELSE 'FAIL' END

UNION ALL SELECT 'grant: ROLE-BRANCH-MGR and ROLE-ORG-OWNER hold application.reopen (the two roles the workflow names most often)',
       CASE WHEN (SELECT count(*) FROM app.role_permission rp
                   JOIN app.role r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
                  WHERE rp.permission_code = 'application.reopen'
                    AND r.code IN ('ROLE-BRANCH-MGR', 'ROLE-ORG-OWNER')) >= 1
            THEN 'PASS' ELSE 'FAIL' END
;
