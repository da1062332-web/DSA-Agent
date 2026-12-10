-- Migration: 20261001000182_merge_owner_and_tenant_admin.sql
-- Module: Access Control (MOD-ACL).
-- Merges Tenant administrator (ROLE-TENANT-ADMIN) into DSA owner (ROLE-ORG-OWNER) and renames ROLE-ORG-OWNER to "Owner":
--   1. Ensures ROLE-ORG-OWNER exists in every customer tenant that held ROLE-TENANT-ADMIN, and renames ROLE-ORG-OWNER to "Owner".
--   2. Copies all non-platform grants from ROLE-TENANT-ADMIN (and ensures core admin permissions) onto ROLE-ORG-OWNER.
--   3. Moves open ROLE-TENANT-ADMIN user assignments to ROLE-ORG-OWNER, deduplicated per (tenant_id, user_id).
--   4. Deletes ROLE-TENANT-ADMIN assignments, permission grants, and role rows in customer tenants (per M-119).
--   5. Updates app.platform_provision_tenant so newly provisioned tenants create ROLE-ORG-OWNER ("Owner").
-- Idempotent. Runs as the migration owner (M-057/M-059 application-login guards do not apply).
-- Verify: tools/sql/0183/verify.sql. Rollback: tools/sql/0183/rollback.sql.
-- Before applying to hosted, take snapshots dsa_backup.role_pre_m183, dsa_backup.role_permission_pre_m183, and
-- dsa_backup.user_role_assignment_pre_m183.

SET search_path = app, extensions, public;

DO $$
DECLARE
  v_created    integer := 0;
  v_renamed    integer := 0;
  v_perms_copy integer := 0;
  v_perms_core integer := 0;
  v_moved      integer := 0;
  v_assign_del integer := 0;
  v_perms_del  integer := 0;
  v_roles_del  integer := 0;
BEGIN
  -- 1. Ensure every customer tenant with ROLE-TENANT-ADMIN also has ROLE-ORG-OWNER
  INSERT INTO app.role (id, tenant_id, code, name, is_template, version, created_at, created_by)
  SELECT 'rol_owner_' || t.id, t.id, 'ROLE-ORG-OWNER', 'Owner', true, 1, now(), 'SYSTEM:migration-0183'
    FROM app.tenant t
   WHERE t.tenant_type <> 'PLATFORM'
     AND EXISTS (SELECT 1 FROM app.role src WHERE src.tenant_id = t.id AND src.code = 'ROLE-TENANT-ADMIN')
     AND NOT EXISTS (SELECT 1 FROM app.role dst WHERE dst.tenant_id = t.id AND dst.code = 'ROLE-ORG-OWNER')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;

  -- 2. Rename ROLE-ORG-OWNER to "Owner" in all customer tenants
  UPDATE app.role r
     SET name = 'Owner',
         version = r.version + 1
    FROM app.tenant t
   WHERE t.id = r.tenant_id
     AND t.tenant_type <> 'PLATFORM'
     AND r.code = 'ROLE-ORG-OWNER'
     AND r.name <> 'Owner';
  GET DIAGNOSTICS v_renamed = ROW_COUNT;

  -- 3a. Copy all non-platform grants from ROLE-TENANT-ADMIN into ROLE-ORG-OWNER
  INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
  SELECT DISTINCT rp.tenant_id, dst.id, rp.permission_code
    FROM app.role_permission rp
    JOIN app.role src ON src.tenant_id = rp.tenant_id AND src.id = rp.role_id AND src.code = 'ROLE-TENANT-ADMIN'
    JOIN app.tenant t ON t.id = src.tenant_id AND t.tenant_type <> 'PLATFORM'
    JOIN app.role dst ON dst.tenant_id = t.id AND dst.code = 'ROLE-ORG-OWNER'
   WHERE rp.permission_code NOT LIKE 'platform.%'
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_perms_copy = ROW_COUNT;

  -- 3b. Ensure every customer tenant's Owner role holds the core administration & integration grants
  INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
  SELECT r.tenant_id, r.id, p.code
    FROM app.role r
    JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
   CROSS JOIN (
     VALUES
       ('user.manage'),
       ('user.read'),
       ('user.invite'),
       ('user.offboard'),
       ('role.manage'),
       ('config.manage'),
       ('audit.read'),
       ('audit.export_evidence'),
       ('api.manage'),
       ('api.read'),
       ('integration.manage'),
       ('integration.read'),
       ('integration.dlq_manage'),
       ('webhook.manage'),
       ('automation.manage'),
       ('automation.operate'),
       ('automation.read'),
       ('automation.author'),
       ('automation.approve'),
       ('automation.execute'),
       ('automation.operator'),
       ('import.run'),
       ('export.run'),
       ('message.send'),
       ('support_ticket.create'),
       ('support_ticket.manage'),
       ('complaint.create'),
       ('complaint.read'),
       ('complaint.manage')
   ) AS g(code)
    JOIN app.permission p ON p.code = g.code
   WHERE r.code = 'ROLE-ORG-OWNER'
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_perms_core = ROW_COUNT;

  -- 4. Move open ROLE-TENANT-ADMIN assignments to ROLE-ORG-OWNER (at most one open assignment per user)
  INSERT INTO app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, created_by)
  SELECT DISTINCT ON (a.tenant_id, a.user_id)
         'ura_m183_own_' || a.id,
         a.tenant_id,
         a.user_id,
         dst.id,
         a.scope_type,
         a.scope_branch_ids,
         'SYSTEM:migration-0183'
    FROM app.user_role_assignment a
    JOIN app.role src ON src.tenant_id = a.tenant_id AND src.id = a.role_id AND src.code = 'ROLE-TENANT-ADMIN'
    JOIN app.tenant t ON t.id = src.tenant_id AND t.tenant_type <> 'PLATFORM'
    JOIN app.role dst ON dst.tenant_id = t.id AND dst.code = 'ROLE-ORG-OWNER'
   WHERE NOT isempty(a.effective_range) AND upper_inf(a.effective_range)
     AND NOT EXISTS (
           SELECT 1 FROM app.user_role_assignment x
            WHERE x.tenant_id = a.tenant_id AND x.user_id = a.user_id AND x.role_id = dst.id
              AND NOT isempty(x.effective_range) AND upper_inf(x.effective_range)
         )
   ORDER BY a.tenant_id, a.user_id, a.id
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_moved = ROW_COUNT;

  -- 5. Delete ROLE-TENANT-ADMIN assignments, permissions, and role rows in customer tenants
  DELETE FROM app.user_role_assignment a
   USING app.role r, app.tenant t
   WHERE r.tenant_id = a.tenant_id AND r.id = a.role_id
     AND t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
     AND r.code = 'ROLE-TENANT-ADMIN';
  GET DIAGNOSTICS v_assign_del = ROW_COUNT;

  DELETE FROM app.role_permission rp
   USING app.role r, app.tenant t
   WHERE r.tenant_id = rp.tenant_id AND r.id = rp.role_id
     AND t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
     AND r.code = 'ROLE-TENANT-ADMIN';
  GET DIAGNOSTICS v_perms_del = ROW_COUNT;

  DELETE FROM app.role r
   USING app.tenant t
   WHERE t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
     AND r.code = 'ROLE-TENANT-ADMIN';
  GET DIAGNOSTICS v_roles_del = ROW_COUNT;

  RAISE NOTICE 'M-183: owner roles created: %, renamed: %, perms copied: %, core perms: %, assignments moved: %, admin assignments deleted: %, admin perms deleted: %, admin roles deleted: %',
    v_created, v_renamed, v_perms_copy, v_perms_core, v_moved, v_assign_del, v_perms_del, v_roles_del;
END
$$;

-- 6. Newly provisioned tenants receive ROLE-ORG-OWNER ("Owner") instead of ROLE-TENANT-ADMIN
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
  VALUES (r, t, 'ROLE-ORG-OWNER', 'Owner', false, p_actor);
  INSERT INTO role_permission (tenant_id, role_id, permission_code)
  SELECT t, r, code FROM permission WHERE code NOT LIKE 'platform.%';
  INSERT INTO app_user (id, tenant_id, idp_subject, email, display_name, user_type, status, availability, primary_branch_id,
                        created_by, updated_by)
  VALUES (u, t, 'invite:' || u, lower(p_admin_email), p_admin_name, 'STAFF', 'INVITED', 'OFF_DUTY', b, p_actor, p_actor);
  INSERT INTO user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, created_by)
  VALUES ('ura_' || new_ulid(), t, u, r, 'TENANT', '{}', p_actor);
  RETURN QUERY SELECT t, u;
END $$;
