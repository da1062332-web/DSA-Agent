-- Migration 0142 (owner: Devyani, task P3-04 of the multi-lender plan): geo check-in.
-- Why: attendance_record proves only that somebody tapped a button. check_in is a timestamptz and nothing else, so a
-- field RM's visit to a client site is indistinguishable from a tap at home, and a DSA that bills a lender for field
-- verification has nothing to show for it. With the browser's location permission the check-in also records where it
-- happened and how good the fix was.
--
-- Location is personal data, so consent is part of the row rather than a setting somewhere else: a coordinate may
-- only exist alongside the moment its owner agreed to it. That is a CHECK, not a convention, because the one thing
-- worse than no location is a location nobody agreed to give.
--
-- No new table, no existing column altered, no row rewritten. attendance_record already has RLS, FORCE RLS, its
-- tenant policy and its GRANT to dsa_app (migration 0052); new columns inherit all four, so there is nothing to
-- re-grant here and the verify script does not look for it.
--
-- Re-runnable: every statement is guarded, so an interrupted hosted apply can be run again.

SET search_path = app, extensions, public;

-- ============================================================================
-- attendance_record: where the check-in happened, and that its owner agreed
-- ============================================================================

-- numeric, not double precision: six decimal places is about 11 cm, far finer than any phone fix, and an exact type
-- means a coordinate read back is the coordinate stored. numeric(9,6) holds latitude (-90..90) and longitude
-- (-180..180) with room to spare.
ALTER TABLE attendance_record ADD COLUMN IF NOT EXISTS latitude  numeric(9,6);
ALTER TABLE attendance_record ADD COLUMN IF NOT EXISTS longitude numeric(9,6);

-- The GPS accuracy radius in metres, as the browser reports it. Kept because it is what makes a coordinate worth
-- anything: a fix accurate to 18 m places someone at a building, one accurate to 3 km places them in a city.
ALTER TABLE attendance_record ADD COLUMN IF NOT EXISTS accuracy_m numeric(7,2);

-- When this staff member agreed to share location. Not a boolean: consent has a date, and a withdrawn consent has to
-- be distinguishable from one never given.
ALTER TABLE attendance_record ADD COLUMN IF NOT EXISTS location_consent_at timestamptz;

DO $$
BEGIN
  -- Half a coordinate is not a weaker coordinate, it is a wrong one: a latitude on its own would put a pin on the
  -- Gulf of Guinea. The pair is stored together or not at all.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_location_pair_check') THEN
    ALTER TABLE attendance_record ADD CONSTRAINT attendance_location_pair_check
      CHECK ((latitude IS NULL) = (longitude IS NULL));
  END IF;

  -- The rule the task turns on: no coordinate without the moment its owner agreed to give it. Consent on its own is
  -- fine (agreed, but the browser got no fix, or the check-in was recorded later); a coordinate on its own is not.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_location_consent_check') THEN
    ALTER TABLE attendance_record ADD CONSTRAINT attendance_location_consent_check
      CHECK (latitude IS NULL OR location_consent_at IS NOT NULL);
  END IF;

  -- A coordinate outside these ranges is a parsing mistake, not a place. Cheap to refuse at the boundary.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_location_range_check') THEN
    ALTER TABLE attendance_record ADD CONSTRAINT attendance_location_range_check
      CHECK (
        (latitude  IS NULL OR latitude  BETWEEN -90  AND 90)
        AND (longitude IS NULL OR longitude BETWEEN -180 AND 180)
      );
  END IF;

  -- An accuracy radius is a distance, so zero and negatives are not weak fixes but broken ones; and an accuracy with
  -- no coordinate under it describes nothing.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_accuracy_check') THEN
    ALTER TABLE attendance_record ADD CONSTRAINT attendance_accuracy_check
      CHECK (accuracy_m IS NULL OR (accuracy_m > 0 AND latitude IS NOT NULL));
  END IF;
END $$;

-- The team map reads one day's located check-ins for a set of users, so the index carries only rows that have a
-- coordinate at all. Most rows never will: a desk-based user checks in without one.
CREATE INDEX IF NOT EXISTS attendance_located_idx
  ON attendance_record (tenant_id, date)
  WHERE latitude IS NOT NULL;
