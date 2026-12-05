-- Roll back migration 0115 (dedupe depth, task P4-03). Refuses while any data written through it exists: a customer review, a dedupe
-- result, a lead with a year of birth, or a lead review flagged for anything but the mobile. Otherwise it drops exactly what 0115 added.
-- One transaction.
BEGIN;
SET LOCAL search_path = app, extensions, public;
DO $$
BEGIN
  IF to_regclass('app.customer_duplicate_review') IS NOT NULL AND EXISTS (SELECT 1 FROM app.customer_duplicate_review) THEN
    RAISE EXCEPTION '0115 rollback refused: customer_duplicate_review has rows';
  END IF;
  IF to_regclass('app.dedupe_result') IS NOT NULL AND EXISTS (SELECT 1 FROM app.dedupe_result) THEN
    RAISE EXCEPTION '0115 rollback refused: dedupe_result has rows';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'lead' AND column_name = 'birth_year')
     AND EXISTS (SELECT 1 FROM app.lead WHERE birth_year IS NOT NULL) THEN
    RAISE EXCEPTION '0115 rollback refused: leads carry a year of birth';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'duplicate_review'
                AND column_name = 'match_reasons')
     AND EXISTS (SELECT 1 FROM app.duplicate_review WHERE match_reasons <> '{MOBILE}') THEN
    RAISE EXCEPTION '0115 rollback refused: lead reviews flagged for e-mail or name, birth year and pincode exist';
  END IF;
END $$;
DROP TABLE IF EXISTS dedupe_result;
DROP TABLE IF EXISTS customer_duplicate_review;
ALTER TABLE duplicate_review DROP CONSTRAINT IF EXISTS duplicate_review_match_reasons_check;
ALTER TABLE duplicate_review DROP COLUMN IF EXISTS match_reasons;
DROP INDEX IF EXISTS lead_dedupe_fuzzy_idx;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_birth_year_check;
ALTER TABLE lead DROP COLUMN IF EXISTS birth_year;
COMMIT;
