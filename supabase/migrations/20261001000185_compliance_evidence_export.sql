-- Migration: 20261001000185_compliance_evidence_export.sql
-- Owner: Dev 1 (audit, MOD-AUD). Role test 2026-12-09, O-02: migration 0042 granted audit.export_evidence to the compliance roles
--   that existed when it ran; roles created later (the QLOAX tenant's ROLE-COMPLIANCE) never got it, so Compliance could read and seal
--   the audit chain but not export an evidence pack. The in-app role editor cannot add it while step-up MFA is off (SUPABASE_MFA_ENABLED
--   =false), so the grant ships here, reviewed like any other change, instead of weakening that check.
-- Grants audit.export_evidence to every ROLE-COMPLIANCE in every tenant (the code 0042 already named). Nothing else.
-- Additive: role grants only. No row is changed or removed. Re-runnable.
-- Verify: tools/sql/0185/verify.sql. Rollback: tools/sql/0185/rollback.sql.

SET search_path = app, extensions, public;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, 'audit.export_evidence'
  FROM app.role r
 WHERE r.code = 'ROLE-COMPLIANCE'
   AND EXISTS (SELECT 1 FROM app.permission p WHERE p.code = 'audit.export_evidence')
ON CONFLICT DO NOTHING;
