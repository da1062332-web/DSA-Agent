-- Roll back migration 0161 (message.send for the sending roles; manual test re-test 7 of 2026-12-03, DEF-22). Owner: Prathamesh.
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- Removes the role grants 0161 added. CAUTION: a grant that already existed before 0161 (from M-006 or M-045 on a tenant that existed then)
-- cannot be told apart from one 0161 added, so this removes it too. Take the snapshot first and restore from it if in doubt.
-- Idempotent.
BEGIN;
SET search_path = app, extensions, public;

DELETE FROM app.role_permission p
 USING app.role r, (VALUES
    ('ROLE-ORG-OWNER', 'message.send'), ('ROLE-TENANT-ADMIN', 'message.send'), ('ROLE-BRANCH-MGR', 'message.send'),
    ('ROLE-TEAM-MGR', 'message.send'), ('ROLE-RM', 'message.send'), ('ROLE-SALES-EXEC', 'message.send'),
    ('ROLE-LOAN-OPS', 'message.send')
  ) AS g(role_code, permission_code)
 WHERE r.tenant_id = p.tenant_id AND r.id = p.role_id AND r.code = g.role_code AND p.permission_code = g.permission_code;

COMMIT;
