-- Rollback migration 0116 (telecaller routing by language and pincode, task P3-01).
-- Refuses while any lead has a preferred language, any queue serves a language or pincode prefix, or any activity is INTERESTED:
-- removing them would lose routing set-up or call history, which needs a decision, not a script. Otherwise it drops the three
-- columns and their checks and puts back the 0003 outcome check. One transaction; run the verify script afterwards (every row
-- then FAILs, as before the apply).
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE v_leads bigint := 0; v_queues bigint := 0; v_acts bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'app' AND table_name = 'lead' AND column_name = 'preferred_language') THEN
    EXECUTE 'SELECT count(*) FROM app.lead WHERE preferred_language IS NOT NULL' INTO v_leads;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'app' AND table_name = 'work_queue' AND column_name = 'languages') THEN
    EXECUTE 'SELECT count(*) FROM app.work_queue WHERE cardinality(languages) > 0 OR cardinality(pincode_prefixes) > 0'
       INTO v_queues;
  END IF;
  SELECT count(*) INTO v_acts FROM app.activity WHERE outcome_code = 'INTERESTED';
  IF v_leads > 0 OR v_queues > 0 OR v_acts > 0 THEN
    RAISE EXCEPTION 'Rollback 0116 refused: % leads with a language, % telecaller queues, % INTERESTED activities',
      v_leads, v_queues, v_acts;
  END IF;
END $$;

ALTER TABLE activity DROP CONSTRAINT IF EXISTS activity_outcome_code_check;
ALTER TABLE activity ADD CONSTRAINT activity_outcome_code_check
  CHECK (outcome_code IS NULL OR outcome_code IN ('CONNECTED','NO_ANSWER','BUSY','SWITCHED_OFF','WRONG_NUMBER',
                                                  'CALLBACK_REQUESTED','NOT_INTERESTED','OTHER'));
ALTER TABLE work_queue DROP CONSTRAINT IF EXISTS work_queue_prefix_needs_language_check;
ALTER TABLE work_queue DROP CONSTRAINT IF EXISTS work_queue_pincode_prefixes_check;
ALTER TABLE work_queue DROP CONSTRAINT IF EXISTS work_queue_languages_check;
ALTER TABLE work_queue DROP COLUMN IF EXISTS pincode_prefixes;
ALTER TABLE work_queue DROP COLUMN IF EXISTS languages;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_preferred_language_check;
ALTER TABLE lead DROP COLUMN IF EXISTS preferred_language;

COMMIT;
