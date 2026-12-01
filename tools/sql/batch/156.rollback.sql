-- Roll back migration 0156 (Telecaller loses lead.qualify). Read the whole file first.
-- Provenance: the runbook takes dsa_backup.role_permission_pre_m156 immediately before 0156 is applied. Only Telecaller lead.qualify
-- rows that the snapshot holds and that are missing now are put back; a grant no Telecaller held before 0156 is never added.
-- REFUSES when the snapshot does not exist. No audit or historical row is touched.
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('dsa_backup.role_permission_pre_m156') IS NULL THEN
    RAISE EXCEPTION 'Refused: the pre-0156 snapshot dsa_backup.role_permission_pre_m156 does not exist. The runbook takes it before 0156 is applied.';
  END IF;
END $$;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT s.tenant_id, s.role_id, s.permission_code
  FROM dsa_backup.role_permission_pre_m156 s
  JOIN app.role r ON r.tenant_id = s.tenant_id AND r.id = s.role_id
 WHERE r.code = 'ROLE-SALES-EXEC' AND s.permission_code = 'lead.qualify'
ON CONFLICT DO NOTHING;
