-- Rollback migration 0169. Refuses while any connector consent exists: consent records are never deleted (consent_record_no_delete), and
-- narrowing the subject CHECK would fail on them anyway. A connector verification already recorded keeps pointing at its consent; it is
-- not affected by this rollback, but no new connector consent can be recorded afterwards, so no further connector can be activated.
SET search_path = app, extensions, public;

DO $$
DECLARE
  held bigint := 0;
BEGIN
  SELECT count(*) INTO held FROM consent_record WHERE subject_type = 'CONNECTOR';
  IF held > 0 THEN
    RAISE EXCEPTION 'Refusing to roll back 0169: % connector consent record(s) exist and are never deleted.', held;
  END IF;
END $$;

DROP INDEX IF EXISTS consent_record_connector_idx;
ALTER TABLE consent_record DROP CONSTRAINT IF EXISTS consent_record_connector_subject_check;
ALTER TABLE consent_record DROP CONSTRAINT IF EXISTS consent_record_connector_fk;
ALTER TABLE consent_record DROP CONSTRAINT IF EXISTS consent_record_subject_type_check;
ALTER TABLE consent_record ADD CONSTRAINT consent_record_subject_type_check CHECK (subject_type IN ('LEAD', 'CUSTOMER'));
ALTER TABLE consent_record DROP COLUMN IF EXISTS connector_id;
