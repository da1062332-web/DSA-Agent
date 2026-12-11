-- Rollback of 20261001000191: gives incentive.own back to the Compliance officer and Lender policy manager roles of every customer tenant.
INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, 'incentive.own'
  FROM app.role r JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
 WHERE r.code IN ('ROLE-COMPLIANCE', 'ROLE-POLICY-MGR')
ON CONFLICT DO NOTHING;
