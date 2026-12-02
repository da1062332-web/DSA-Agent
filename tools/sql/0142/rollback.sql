-- Rollback migration 0142 (attendance geo check-in, task P3-04).
--
-- DESTRUCTIVE. This takes the location off every check-in that has one, and with it the record that its owner
-- consented to give it. Neither is recoverable: the coordinate exists nowhere else, and a consent that leaves no
-- trace is worse than no consent at all, because the next apply cannot tell who had already agreed.
--
-- Take a snapshot first (docs/HOSTED_MIGRATION_RUNBOOK.md). The guard below refuses to run while any attendance row
-- carries a coordinate or a recorded consent, so a rollback can only be a true undo of an apply nobody has used yet.
-- To roll back after real use, export those rows and then drop the guard deliberately, with the owner's agreement on
-- the record.
SET search_path = app, extensions, public;

DO $$
DECLARE
  located bigint := 0;
  consented bigint := 0;
BEGIN
  IF to_regclass('app.attendance_record') IS NULL THEN
    RETURN;
  END IF;

  -- to_jsonb(t) ->> 'col', not the column by name: this script has to parse on a database where 0142 was never
  -- applied, and an unknown column name fails at parse time even inside a branch that would not be taken.
  SELECT count(*) INTO located
    FROM attendance_record a
   WHERE (to_jsonb(a) ->> 'latitude') IS NOT NULL;

  SELECT count(*) INTO consented
    FROM attendance_record a
   WHERE (to_jsonb(a) ->> 'location_consent_at') IS NOT NULL;

  IF located > 0 OR consented > 0 THEN
    RAISE EXCEPTION
      'Refusing to roll back 0142: % check-in(s) carry a coordinate and % carry a recorded location consent. Export them first.',
      located, consented;
  END IF;
END $$;

DROP INDEX IF EXISTS attendance_located_idx;

ALTER TABLE attendance_record DROP CONSTRAINT IF EXISTS attendance_accuracy_check;
ALTER TABLE attendance_record DROP CONSTRAINT IF EXISTS attendance_location_range_check;
ALTER TABLE attendance_record DROP CONSTRAINT IF EXISTS attendance_location_consent_check;
ALTER TABLE attendance_record DROP CONSTRAINT IF EXISTS attendance_location_pair_check;

ALTER TABLE attendance_record DROP COLUMN IF EXISTS location_consent_at;
ALTER TABLE attendance_record DROP COLUMN IF EXISTS accuracy_m;
ALTER TABLE attendance_record DROP COLUMN IF EXISTS longitude;
ALTER TABLE attendance_record DROP COLUMN IF EXISTS latitude;
