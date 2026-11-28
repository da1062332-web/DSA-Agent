-- Rollback migration 0106 (bank-statement analysis, task P4-15).
-- Refuses while any analysis row exists, or while any consent uses BANK_STATEMENT_ANALYSIS: removing either would destroy loan-file or
-- consent records, which needs a decision, not a script. Otherwise it removes the grants and the two permissions, restores the five-value
-- consent purpose check, and drops the empty table. One transaction; run the verify script afterwards (its rows then FAIL, as before).
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE v_rows bigint;
BEGIN
  IF to_regclass('app.bank_statement_analysis') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM app.bank_statement_analysis' INTO v_rows;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'Rollback 0106 refused: % bank statement analysis rows exist', v_rows;
    END IF;
  END IF;
  SELECT count(*) INTO v_rows FROM app.consent_record WHERE purpose = 'BANK_STATEMENT_ANALYSIS';
  IF v_rows > 0 THEN
    RAISE EXCEPTION 'Rollback 0106 refused: % consents use BANK_STATEMENT_ANALYSIS', v_rows;
  END IF;
END $$;

DELETE FROM app.role_permission WHERE permission_code IN ('bank_analysis.run', 'bank_analysis.read');
DELETE FROM app.permission WHERE code IN ('bank_analysis.run', 'bank_analysis.read');

ALTER TABLE app.consent_record DROP CONSTRAINT IF EXISTS consent_record_purpose_check;
ALTER TABLE app.consent_record ADD CONSTRAINT consent_record_purpose_check CHECK (purpose IN (
  'CONTACT', 'LOAN_PROCESSING', 'SHARE_WITH_LENDER', 'VERIFICATION_CHECK', 'MARKETING'));

DROP TABLE IF EXISTS bank_statement_analysis;

COMMIT;
