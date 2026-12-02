-- Migration 0156 (owner: Bhushan, second block 0156-0159; task P3-01 follow-up, asked for by the project owner on 2026-12-01).
-- Why: the telecaller calls, logs the outcome and hands an interested lead to the branch relationship manager; qualifying and
-- disqualifying a lead is the RM's or a manager's decision. The Telecaller role (ROLE-SALES-EXEC) still held lead.qualify, so the
-- lead page offered a telecaller "Qualify Lead" and "Disqualify" and the API accepted them (T-LEAD-04, T-LEAD-05).
-- Removes that one grant from ROLE-SALES-EXEC in every customer tenant. A telecaller keeps lead.read, lead.create and lead.update on
-- their own leads, so Call, Log call (including "Not interested" and "Wrong number") and Hand over to RM are unchanged; a manager or
-- the RM disqualifies. No other role and no other code changes. Roles, assignments and audit rows are untouched.
-- The same pair is ROLE_GRANT_TRIMS_M156 in seeds/demo/platform.ts, so a newly provisioned tenant matches; TEST-PERM-M156 compares.
-- Take the snapshot dsa_backup.role_permission_pre_m156 first: tools/sql/batch/156.rollback.sql restores from it.
-- Verify: tools/sql/batch/156.verify.sql. Idempotent: a second run deletes nothing.

SET search_path = app, extensions, public;

DELETE FROM app.role_permission rp
 USING app.role r, app.tenant t
 WHERE rp.tenant_id = r.tenant_id
   AND rp.role_id = r.id
   AND t.id = r.tenant_id
   AND t.tenant_type <> 'PLATFORM'
   AND (r.code, rp.permission_code) IN (
     SELECT g.role_code, g.permission_code FROM (
  VALUES
    -- Telecaller: calls and hands over; the RM or a manager qualifies or disqualifies
    ('ROLE-SALES-EXEC', 'lead.qualify')
  ) AS g(role_code, permission_code)
   );
