-- Rollback migration 0106 (bank-statement analysis, task P4-15).
-- Refuses while any analysis row exists, or while any consent uses BANK_STATEMENT_ANALYSIS: removing either would destroy loan-file or
-- consent records, which needs a decision, not a script. Otherwise it removes the grants and the two permissions, removes BANK_STATEMENT_ANALYSIS from the
-- consent purpose check (keeping every other value), and drops the empty table. One transaction; run the verify script afterwards (its rows then FAIL, as before).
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

-- Removes only BANK_STATEMENT_ANALYSIS from the current list, so a value added later (BUREAU_PULL, migration 0130) is kept.
DO $$
DECLARE v_name text; v_def text; v_values text[];
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO v_name, v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%''MARKETING''%' AND pg_get_constraintdef(c.oid) NOT LIKE '%purpose_target%';
  IF v_name IS NULL THEN RAISE EXCEPTION 'Rollback 0106: the consent_record purpose check was not found'; END IF;
  SELECT array_agg(m[1] ORDER BY n) INTO v_values FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
  IF 'BANK_STATEMENT_ANALYSIS' = ANY (v_values) THEN
    EXECUTE format('ALTER TABLE app.consent_record DROP CONSTRAINT %I', v_name);
    EXECUTE format('ALTER TABLE app.consent_record ADD CONSTRAINT %I CHECK (purpose IN (%s))', v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.o)
         FROM unnest(array_remove(v_values, 'BANK_STATEMENT_ANALYSIS')) WITH ORDINALITY AS u(v, o)));
  END IF;
END $$;

DROP TABLE IF EXISTS bank_statement_analysis;

COMMIT;
