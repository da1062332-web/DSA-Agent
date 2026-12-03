-- Migration 0161 (owner: Prathamesh, manual test re-test 7 of 2026-12-03, DEF-22). Not applied to hosted.
-- Number: the first after the highest (0160) that no lane reserved, as M-160 did; Prathamesh's range 0130 to 0139 is used up.
-- Why: MSG-03 and MSG-04 cannot be run. The Dispatch tab shows its Dispatch Message button only with message.send (MessageComposer.tsx), and
--   POST /v1/messages refuses without it, but no role of the tested tenant holds it. M-006 and M-045 granted message.send only to the roles of
--   the tenants that existed when they ran, and the demo seed that later tenants are provisioned from never had it: the same gap 0139 closed
--   for the complaint codes.
--
-- What it does (additive; no row is changed or removed): grants message.send to these roles of every non-platform tenant, the list of M-045:
--     DSA owner, Tenant admin, Branch manager, Team manager, RM, Telecaller (sales executive), Loan operations
--   M-104 (P0-07, each role sees only the screens its job needs) kept message.send on all seven, so this matches the role matrix.
--   TO CONFIRM with the roles owner (Dev 1) and Vaibhav. The same pairs are ROLE_GRANTS_M161 in seeds/demo/platform.ts, so a newly provisioned
--   tenant matches; TEST-PERM-M161 compares.
--
-- Needs: the permission code message.send (M-006, M-045). Idempotent: a second run changes nothing. No application code depends on it.
-- Verify: tools/sql/0161/verify.sql. Rollback: tools/sql/0161/rollback.sql.

SET search_path = app, extensions, public;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-ORG-OWNER',    'message.send'),
    ('ROLE-TENANT-ADMIN', 'message.send'),
    ('ROLE-BRANCH-MGR',   'message.send'),
    ('ROLE-TEAM-MGR',     'message.send'),
    ('ROLE-RM',           'message.send'),
    ('ROLE-SALES-EXEC',   'message.send'),
    ('ROLE-LOAN-OPS',     'message.send')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN app.permission p ON p.code = g.permission_code
ON CONFLICT DO NOTHING;
