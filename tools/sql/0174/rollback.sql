-- Rollback migration 0174. Refuses while any fee disclosure or KFS receipt exists: they are the record of what each customer was
-- shown and received. After a rollback the API cannot find a disclosure, so no file can be submitted until the code is rolled back too.
SET search_path = app, extensions, public;

DO $$
DECLARE
  held bigint := 0;
BEGIN
  IF to_regclass('app.fee_disclosure') IS NOT NULL THEN
    SELECT held + count(*) INTO held FROM fee_disclosure;
  END IF;
  IF to_regclass('app.kfs_receipt') IS NOT NULL THEN
    SELECT held + count(*) INTO held FROM kfs_receipt;
  END IF;
  IF held > 0 THEN
    RAISE EXCEPTION 'Refusing to roll back 0174: % fee disclosure or KFS receipt record(s) exist.', held;
  END IF;
END $$;

DROP TABLE IF EXISTS kfs_receipt;
DROP TABLE IF EXISTS fee_disclosure;
