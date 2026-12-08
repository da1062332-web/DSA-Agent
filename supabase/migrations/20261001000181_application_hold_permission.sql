-- Migration: 20261001000181_application_hold_permission.sql
-- Owner: Dev 3 (applications). TC-WF3-010 (Workflow 3 issue list, 2026-12-05): the workflow lists Hold as a manager action, but the
--   hold route checked application.update, which the RM holds, so the RM could hold a file. This adds the code application.hold and
--   grants it to the manager roles that already hold application.reopen (TEAM-MGR, BRANCH-MGR, ORG-OWNER), in every tenant that exists.
-- Additive: one catalogue row and role grants. No row is changed or removed. Re-runnable.
-- Verify: tools/sql/0181/verify.sql. Rollback: tools/sql/0181/rollback.sql (removes the grants only; the catalogue row stays).
-- Seed mirror: ROLE_GRANTS_M181 in seeds/demo/platform.ts, so a newly provisioned tenant matches (TEST-PERM-M181).

SET search_path = app, extensions, public;

INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('application.hold', 'Put an application on hold, or clear the hold', 'TC-WF3-010')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.code
  FROM app.role r
  JOIN (VALUES
    ('ROLE-TEAM-MGR', 'application.hold'),
    ('ROLE-BRANCH-MGR', 'application.hold'),
    ('ROLE-ORG-OWNER', 'application.hold')
  ) AS g(role_code, code) ON g.role_code = r.code
ON CONFLICT DO NOTHING;
