-- Roll back migration 0183 (restore ROLE-TENANT-ADMIN and original ROLE-ORG-OWNER state from pre-m183 snapshots).
-- Requires dsa_backup.role_pre_m183, dsa_backup.role_permission_pre_m183, and dsa_backup.user_role_assignment_pre_m183.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('dsa_backup.role_pre_m183') IS NULL
     OR to_regclass('dsa_backup.role_permission_pre_m183') IS NULL
     OR to_regclass('dsa_backup.user_role_assignment_pre_m183') IS NULL THEN
    RAISE EXCEPTION 'Rollback 0183 refused: pre-m183 snapshots in dsa_backup are missing';
  END IF;
END $$;

-- Remove assignments and roles created by 0183
DELETE FROM app.user_role_assignment WHERE created_by = 'SYSTEM:migration-0183';

DELETE FROM app.role_permission rp
 USING app.role r
 WHERE r.tenant_id = rp.tenant_id AND r.id = rp.role_id AND r.created_by = 'SYSTEM:migration-0183';

DELETE FROM app.role WHERE created_by = 'SYSTEM:migration-0183';

-- Restore ROLE-TENANT-ADMIN rows, grants, and assignments
INSERT INTO app.role
SELECT s.* FROM dsa_backup.role_pre_m183 s
 WHERE s.code = 'ROLE-TENANT-ADMIN'
ON CONFLICT DO NOTHING;

INSERT INTO app.role_permission
SELECT sp.* FROM dsa_backup.role_permission_pre_m183 sp
  JOIN dsa_backup.role_pre_m183 sr ON sr.tenant_id = sp.tenant_id AND sr.id = sp.role_id
 WHERE sr.code = 'ROLE-TENANT-ADMIN'
ON CONFLICT DO NOTHING;

INSERT INTO app.user_role_assignment
SELECT sa.* FROM dsa_backup.user_role_assignment_pre_m183 sa
  JOIN dsa_backup.role_pre_m183 sr ON sr.tenant_id = sa.tenant_id AND sr.id = sa.role_id
 WHERE sr.code = 'ROLE-TENANT-ADMIN'
ON CONFLICT DO NOTHING;

-- Restore ROLE-ORG-OWNER name/version and remove grants added only by 0183
UPDATE app.role r
   SET name = s.name,
       version = s.version
  FROM dsa_backup.role_pre_m183 s
 WHERE s.tenant_id = r.tenant_id AND s.id = r.id AND s.code = 'ROLE-ORG-OWNER';

DELETE FROM app.role_permission rp
 USING app.role r
 WHERE r.tenant_id = rp.tenant_id AND r.id = rp.role_id AND r.code = 'ROLE-ORG-OWNER'
   AND NOT EXISTS (
     SELECT 1 FROM dsa_backup.role_permission_pre_m183 sp
      WHERE sp.tenant_id = rp.tenant_id AND sp.role_id = rp.role_id AND sp.permission_code = rp.permission_code
   );

CREATE OR REPLACE FUNCTION platform_provision_tenant(
  p_slug text, p_legal_name text, p_type text, p_region text, p_timezone text,
  p_admin_email text, p_admin_name text, p_actor text
) RETURNS TABLE (tenant_id text, admin_user_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  t text := 'ten_' || new_ulid();
  o text := 'org_' || new_ulid();
  b text := 'br_' || new_ulid();
  r text := 'role_' || new_ulid();
  u text := 'usr_' || new_ulid();
BEGIN
  PERFORM platform_require_realm();
  INSERT INTO tenant (id, slug, legal_name, tenant_type, data_region, timezone, status, created_by)
  VALUES (t, p_slug, p_legal_name, p_type, p_region, p_timezone, 'ACTIVE', p_actor);
  INSERT INTO organisation (id, tenant_id, legal_name, constitution, status, created_by, updated_by)
  VALUES (o, t, p_legal_name, 'OTHER', 'ACTIVE', p_actor, p_actor);
  INSERT INTO branch (id, tenant_id, organisation_id, code, name, status, created_by, updated_by)
  VALUES (b, t, o, 'HO', 'Head office', 'ACTIVE', p_actor, p_actor);
  INSERT INTO role (id, tenant_id, code, name, is_template, created_by)
  VALUES (r, t, 'ROLE-TENANT-ADMIN', 'Tenant administrator', false, p_actor);
  INSERT INTO role_permission (tenant_id, role_id, permission_code)
  SELECT t, r, code FROM permission WHERE code NOT LIKE 'platform.%';
  INSERT INTO app_user (id, tenant_id, idp_subject, email, display_name, user_type, status, availability, primary_branch_id,
                        created_by, updated_by)
  VALUES (u, t, 'invite:' || u, lower(p_admin_email), p_admin_name, 'STAFF', 'INVITED', 'OFF_DUTY', b, p_actor, p_actor);
  INSERT INTO user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, created_by)
  VALUES ('ura_' || new_ulid(), t, u, r, 'TENANT', '{}', p_actor);
  RETURN QUERY SELECT t, u;
END $$;

COMMIT;
