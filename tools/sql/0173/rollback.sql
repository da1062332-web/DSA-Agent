-- Rollback migration 0173. Refuses while any compliance record exists: they are the record of what each connector signed and holds,
-- and dropping the table would lose them. After a rollback the API's activation check cannot find an undertaking, so no connector can
-- be activated until the code is rolled back too.
SET search_path = app, extensions, public;

DO $$
DECLARE
  held bigint := 0;
BEGIN
  IF to_regclass('app.connector_compliance_record') IS NOT NULL THEN
    SELECT count(*) INTO held FROM connector_compliance_record;
  END IF;
  IF held > 0 THEN
    RAISE EXCEPTION 'Refusing to roll back 0173: % connector compliance record(s) exist.', held;
  END IF;
END $$;

DROP TABLE IF EXISTS connector_compliance_record;
