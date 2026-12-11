-- Roll back migration 0185 (audit.export_evidence for ROLE-COMPLIANCE, O-02). WRITES. Run inside the one-transaction wrapper.
-- Removes the grant from ROLE-COMPLIANCE only. Caution: grants 0042 made to the same role code in older tenants go too, which matches
-- the state before 0042 for that role. Idempotent.
BEGIN;
SET search_path = app, extensions, public;

DELETE FROM app.role_permission p
 USING app.role r
 WHERE r.tenant_id = p.tenant_id AND r.id = p.role_id
   AND r.code = 'ROLE-COMPLIANCE' AND p.permission_code = 'audit.export_evidence';

COMMIT;
-- Rollback of 20261001000185_platform_bind_owner_account.sql: drops the function. No data is touched.
DROP FUNCTION IF EXISTS app.platform_bind_owner_account(text, text, text, timestamptz, text);
