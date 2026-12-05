-- Migration 0165 (manual test round R11 of 2026-12-05, DEF-R11-03 / WF8-01). Not applied to hosted.
-- Number: the first after the highest (0164) that no lane reserved, as M-160 and M-161 did.
-- Why: /automations and every /v1/automations route are refused for every user of the tested tenant, the DSA owner included: no role holds
--   automation.read (or author, approve, execute, operator). M-041 granted these to the DSA owner and Tenant admin only of the tenants that
--   existed when it ran; the demo seed that later tenants are provisioned from gave Tenant admin automation.manage and automation.operate,
--   two codes the automation API never checks. M-104 (P0-07) then took automation.read and automation.execute off Branch manager and Loan
--   operations ("automation setup belongs to the owner"), which left nobody.
--
-- What it does (additive; no row is changed or removed): grants the five automation codes of M-041 to DSA owner and Tenant admin of every
--   non-platform tenant, the roles M-041 named. Maker-checker inside the module (automation.approve) is unchanged.
--   TO CONFIRM with the roles owner (Dev 1) and Vaibhav. The same pairs are ROLE_GRANTS_M165 in seeds/demo/platform.ts, so a newly
--   provisioned tenant matches; TEST-PERM-M165 compares.
--
-- Needs: the permission codes of M-041. Idempotent: a second run changes nothing. No application code depends on it.
-- Verify: tools/sql/0165/verify.sql. Rollback: tools/sql/0165/rollback.sql.

SET search_path = app, extensions, public;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-ORG-OWNER',    'automation.read'),
    ('ROLE-ORG-OWNER',    'automation.author'),
    ('ROLE-ORG-OWNER',    'automation.approve'),
    ('ROLE-ORG-OWNER',    'automation.execute'),
    ('ROLE-ORG-OWNER',    'automation.operator'),
    ('ROLE-TENANT-ADMIN', 'automation.read'),
    ('ROLE-TENANT-ADMIN', 'automation.author'),
    ('ROLE-TENANT-ADMIN', 'automation.approve'),
    ('ROLE-TENANT-ADMIN', 'automation.execute'),
    ('ROLE-TENANT-ADMIN', 'automation.operator')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN app.permission p ON p.code = g.permission_code
ON CONFLICT DO NOTHING;
