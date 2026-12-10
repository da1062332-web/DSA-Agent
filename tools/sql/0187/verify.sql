-- Verify 20261001000187: the permission exists and no Owner role holds it. Read-only.
SELECT CASE WHEN EXISTS (SELECT 1 FROM app.permission WHERE code = 'incentive.own')
            THEN 'PASS: incentive.own is in the catalogue' ELSE 'FAIL: incentive.own is missing' END AS result
UNION ALL
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id
                              WHERE rp.permission_code = 'incentive.own' AND r.code = 'ROLE-ORG-OWNER')
            THEN 'PASS: no Owner role holds incentive.own' ELSE 'FAIL: an Owner role holds incentive.own' END
UNION ALL
SELECT 'INFO: ' || count(*) || ' role(s) hold incentive.own' FROM app.role_permission WHERE permission_code = 'incentive.own';
