-- Migration: 20261001000187_incentive_own_permission.sql
-- Owner: Dev 1 (shell). "My incentives" in the sidebar was open to every staff user because it had no permission rule, so a DSA owner who is
--   on no incentive plan saw it too. It now needs incentive.own. Every role that existed keeps seeing it (granted below to every role of a
--   customer tenant except ROLE-ORG-OWNER); an administrator gives it to a new or custom role on the Access control screen, and takes it
--   from a role that is paid no incentive. The API is unchanged: GET /v1/staff-incentives/me still returns only the caller's own lines.
-- Additive and re-runnable (ON CONFLICT DO NOTHING). Verify: tools/sql/0187/verify.sql. Rollback: tools/sql/0187/rollback.sql.

INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('incentive.own', 'See My incentives: the signed-in user''s own staff incentives of approved months', 'M-187')
ON CONFLICT DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, 'incentive.own'
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
 WHERE r.code <> 'ROLE-ORG-OWNER'
ON CONFLICT DO NOTHING;
