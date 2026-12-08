-- Rollback migration 0179. Refuses when an Account Aggregator request exists, because aa_consent_request is the only record of what the
-- customer was asked and decided, and an analysis may name one: copy app.aa_consent_request (pg_dump) and clear the rows deliberately first.
-- Also refuses while a consent_record uses BANK_STATEMENT_AA (withdrawing does not remove the row; such rows must be dealt with by hand).
-- An AA_CONSENT_FETCH job still waiting in the job queue finds no table and fails; delete those jobs first (job_type = 'AA_CONSENT_FETCH').
SET search_path = app, extensions, public;

DO $$
DECLARE v_name text; v_def text; v_values text[];
BEGIN
  IF to_regclass('app.aa_consent_request') IS NOT NULL AND EXISTS (SELECT 1 FROM app.aa_consent_request) THEN
    RAISE EXCEPTION 'Refusing to roll back 0179: app.aa_consent_request holds rows. Copy them out and delete them first.';
  END IF;
  IF EXISTS (SELECT 1 FROM app.consent_record WHERE purpose = 'BANK_STATEMENT_AA') THEN
    RAISE EXCEPTION 'Refusing to roll back 0179: consent_record rows use BANK_STATEMENT_AA.';
  END IF;

  -- 3. The analysis goes back to "1 to 24 document versions" (no row names a request, as the table above is empty).
  ALTER TABLE app.bank_statement_analysis DROP CONSTRAINT IF EXISTS bank_statement_analysis_source_check;
  ALTER TABLE app.bank_statement_analysis DROP CONSTRAINT IF EXISTS bank_statement_analysis_aa_consent_fk;
  DROP INDEX IF EXISTS app.bank_statement_analysis_aa_uq;
  ALTER TABLE app.bank_statement_analysis DROP COLUMN IF EXISTS aa_consent_request_id;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.bank_statement_analysis'::regclass AND contype = 'c'
                    AND pg_get_constraintdef(oid) LIKE '%cardinality(document_version_ids)%') THEN
    ALTER TABLE app.bank_statement_analysis ADD CONSTRAINT bank_statement_analysis_document_version_ids_check
      CHECK (cardinality(document_version_ids) BETWEEN 1 AND 24);
  END IF;

  -- 2. The purpose list without BANK_STATEMENT_AA, every other value kept in its order.
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO v_name, v_def FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%''BANK_STATEMENT_AA''%' AND pg_get_constraintdef(c.oid) NOT LIKE '%purpose_target%';
  IF v_name IS NOT NULL THEN
    SELECT array_agg(m[1] ORDER BY n) INTO v_values
      FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n)
     WHERE m[1] <> 'BANK_STATEMENT_AA';
    EXECUTE format('ALTER TABLE app.consent_record DROP CONSTRAINT %I', v_name);
    EXECUTE format('ALTER TABLE app.consent_record ADD CONSTRAINT %I CHECK (purpose IN (%s))', v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.o) FROM unnest(v_values) WITH ORDINALITY AS u(v, o)));
  END IF;
END $$;

-- 1. The table.
DROP TABLE IF EXISTS app.aa_consent_request;
