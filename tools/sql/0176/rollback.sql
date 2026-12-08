-- Rollback migration 0176. Refuses while any breach is recorded: the register is the evidence of what was reported and when.
SET search_path = app, extensions, public;

DO $$
DECLARE
  held bigint := 0;
BEGIN
  IF to_regclass('app.data_breach') IS NOT NULL THEN
    SELECT count(*) INTO held FROM data_breach;
  END IF;
  IF held > 0 THEN
    RAISE EXCEPTION 'Refusing to roll back 0176: % data breach record(s) exist.', held;
  END IF;
END $$;

DROP TABLE IF EXISTS data_breach;
