-- Rollback migration 0180 (F-04 staff incentives).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- REFUSED, changing nothing, while any incentive run exists: a run is a record of what was approved for payroll. Plans alone are dropped
-- (data loss: the plans and their slabs). Removes the three permissions and their grants.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('app.staff_incentive_run') IS NOT NULL AND EXISTS (SELECT 1 FROM app.staff_incentive_run) THEN
    RAISE EXCEPTION 'Refusing to roll back 0180: staff incentive runs exist; they are payroll records';
  END IF;
END $$;

DELETE FROM app.role_permission WHERE permission_code IN ('incentive.read', 'incentive.manage', 'incentive.approve');
DELETE FROM app.permission WHERE code IN ('incentive.read', 'incentive.manage', 'incentive.approve');

DROP TABLE IF EXISTS app.staff_incentive_line;
DROP TABLE IF EXISTS app.staff_incentive_run;
DROP TABLE IF EXISTS app.staff_incentive_plan;
DROP FUNCTION IF EXISTS app.staff_incentive_slabs_ok(jsonb, text);

COMMIT;
