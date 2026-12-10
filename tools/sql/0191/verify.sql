-- Verify 20261001000191: no Compliance officer or Lender policy manager role holds incentive.own. Read-only.
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM app.role_permission rp JOIN app.role r ON r.id = rp.role_id
                              WHERE rp.permission_code = 'incentive.own' AND r.code IN ('ROLE-COMPLIANCE', 'ROLE-POLICY-MGR'))
            THEN 'PASS: Compliance officer and Lender policy manager do not hold incentive.own'
            ELSE 'FAIL: a Compliance officer or Lender policy manager role still holds incentive.own' END AS result;
