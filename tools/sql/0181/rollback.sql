-- Roll back migration 0181 (application.hold grants for the manager roles, TC-WF3-010). WRITES. Run inside the one-transaction wrapper.
-- Removes the three role grants 0181 added. The catalogue row for application.hold stays, so nothing else needs changing. Idempotent.
-- Caution: with the grants removed, the hold route refuses every user, so take the snapshot first and roll back only if the route is also reverted.
BEGIN;
SET search_path = app, extensions, public;

DELETE FROM app.role_permission p
 USING app.role r, (VALUES
    ('ROLE-TEAM-MGR', 'application.hold'),
    ('ROLE-BRANCH-MGR', 'application.hold'),
    ('ROLE-ORG-OWNER', 'application.hold')
  ) AS g(role_code, permission_code)
 WHERE r.tenant_id = p.tenant_id AND r.id = p.role_id AND r.code = g.role_code AND p.permission_code = g.permission_code;

COMMIT;
