-- Rollback migration 0155 (automatic credit review).
-- Refuses while any review run exists: the runs are the record of what the system approved. Otherwise it drops the empty table and
-- removes the flag with its tenant overrides. One transaction; run the verify script afterwards (its rows then FAIL).
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE v_rows bigint;
BEGIN
  IF to_regclass('app.application_auto_review') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM app.application_auto_review' INTO v_rows;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'Rollback 0155 refused: % automatic review runs exist', v_rows;
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS application_auto_review;
DELETE FROM tenant_feature_flag WHERE key = 'application.auto_credit_review';
DELETE FROM feature_flag WHERE key = 'application.auto_credit_review' AND scope = 'TENANT';

COMMIT;
