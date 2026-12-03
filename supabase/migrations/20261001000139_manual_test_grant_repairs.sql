-- Migration 0139 (owner: Prathamesh, from the manual test report of 2026-12-02). Not applied to hosted.
-- Why: three defects of that report are missing database rights, not code.
--   * ADM-02: saving the configuration page always failed (500) because the API writes the tenant's time zone and dsa_app holds no UPDATE on
--     tenant at all (M-001 grants SELECT and INSERT only).
--   * CMP-01 to CMP-04 (DEF-01): no role of the tested tenant holds complaint.create, complaint.manage or complaint.read, so the complaints screen
--     says "You do not have permission" to everyone, Tenant admin and DSA owner included. M-034 granted them only to the roles that existed when
--     it ran, partly under role codes that no migration or seed creates (ROLE-SUPERVISOR, ROLE-AGENT; see M-103), and the demo seed that later
--     tenants are provisioned from never had them.
--   * LEAD-09 (DEF-01): the same happened to lead.reopen (M-085 granted it to the roles of the tenants that existed then).
--
-- What it does (additive; no row is changed or removed):
--   1. GRANT UPDATE (timezone) ON tenant TO dsa_app: that one column, and the tenant_self row policy (id = app_tenant()) still limits it to
--      the caller's own tenant.
--   2. The complaint and lead-reopen grants below, to every non-platform tenant's roles of these codes. Who gets what follows M-034 and M-085,
--      with the dead codes replaced by the roles that took their work (ROLE-SUPERVISOR -> Branch manager and Team manager, ROLE-AGENT -> RM and
--      Telecaller), and Compliance added to complaint handling (grievance redressal). TO CONFIRM with the roles owner (Dev 1) and Vaibhav.
--        complaint.create, complaint.read : Tenant admin, DSA owner, Branch manager, Team manager, RM, Telecaller, Compliance
--        complaint.manage                 : Tenant admin, DSA owner, Branch manager, Team manager, Compliance
--        lead.reopen                      : DSA owner, Branch manager, Team manager (as M-085)
--      The same pairs are ROLE_GRANTS_M139 in seeds/demo/platform.ts, so a newly provisioned tenant matches; TEST-PERM-M139 compares.
--
-- Needs: the permission codes complaint.create and complaint.manage (M-034), complaint.read (M-098) and lead.reopen (M-060). Idempotent: a second
-- run changes nothing. Apply it before the application code of the same change, which writes tenant.timezone only when it changes.
-- Verify: tools/sql/0139/verify.sql. Rollback: tools/sql/0139/rollback.sql.

SET search_path = app, extensions, public;

-- 1. The tenant's time zone, from the configuration page ------------------------------------------------------------------------------------
GRANT UPDATE (timezone) ON tenant TO dsa_app;

-- 2. Complaint handling and lead reopen ------------------------------------------------------------------------------------------------------
INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-TENANT-ADMIN', 'complaint.create'), ('ROLE-TENANT-ADMIN', 'complaint.read'), ('ROLE-TENANT-ADMIN', 'complaint.manage'),
    ('ROLE-ORG-OWNER',    'complaint.create'), ('ROLE-ORG-OWNER',    'complaint.read'), ('ROLE-ORG-OWNER',    'complaint.manage'),
    ('ROLE-BRANCH-MGR',   'complaint.create'), ('ROLE-BRANCH-MGR',   'complaint.read'), ('ROLE-BRANCH-MGR',   'complaint.manage'),
    ('ROLE-TEAM-MGR',     'complaint.create'), ('ROLE-TEAM-MGR',     'complaint.read'), ('ROLE-TEAM-MGR',     'complaint.manage'),
    ('ROLE-COMPLIANCE',   'complaint.create'), ('ROLE-COMPLIANCE',   'complaint.read'), ('ROLE-COMPLIANCE',   'complaint.manage'),
    ('ROLE-RM',           'complaint.create'), ('ROLE-RM',           'complaint.read'),
    ('ROLE-SALES-EXEC',   'complaint.create'), ('ROLE-SALES-EXEC',   'complaint.read'),
    ('ROLE-ORG-OWNER',    'lead.reopen'),
    ('ROLE-BRANCH-MGR',   'lead.reopen'),
    ('ROLE-TEAM-MGR',     'lead.reopen')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN app.permission p ON p.code = g.permission_code
ON CONFLICT DO NOTHING;
