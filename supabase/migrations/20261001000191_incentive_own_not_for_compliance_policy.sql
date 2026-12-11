-- Migration: 20261001000191_incentive_own_not_for_compliance_policy.sql
-- Owner: Dev 1 (shell). M-187 gave incentive.own to every customer-tenant role except the Owner, so the Compliance officer and the Lender policy manager
--   saw My incentives although neither is paid a staff incentive. Their incentive.own grant is removed (owner decision, 2026-12-10). An administrator can
--   give it back on the Access control screen. Deletes role_permission rows only; no role, assignment or audit row is touched. Idempotent.
-- Verify: tools/sql/0191/verify.sql. Rollback: tools/sql/0191/rollback.sql.

DELETE FROM app.role_permission rp
 USING app.role r
 WHERE rp.role_id = r.id
   AND rp.permission_code = 'incentive.own'
   AND r.code IN ('ROLE-COMPLIANCE', 'ROLE-POLICY-MGR');
