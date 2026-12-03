-- Rollback migration 0146 (per-lender statement mapping, task P2-02).
--
-- DESTRUCTIVE. This drops every saved mapping: which column of a lender's file holds what, how that lender writes
-- dates and how it writes a reversal. Each one was entered by hand against a real file, and nothing else records
-- it, so a dropped row has to be rebuilt from the next statement that arrives.
--
-- Rolling back also returns every lender to the old behaviour, where the parser guesses its columns from the header
-- row. That is the behaviour this migration exists to end, so a rollback after real use is a decision, not a tidy-up.
--
-- Take a snapshot first (docs/HOSTED_MIGRATION_RUNBOOK.md) and export the table. The guard below refuses to run
-- while it holds a row, so a rollback can only be a true undo of an apply nobody has used yet.
SET search_path = app, extensions, public;

DO $$
DECLARE
  rows_held bigint := 0;
BEGIN
  IF to_regclass('app.lender_statement_mapping') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM lender_statement_mapping' INTO rows_held;
  END IF;

  IF rows_held > 0 THEN
    RAISE EXCEPTION
      'Refusing to roll back 0146: % lender statement mapping(s) would be destroyed, and each was entered by hand against a real file. Export them first.',
      rows_held;
  END IF;
END $$;

-- The policy and the touch trigger go with the table.
DROP TABLE IF EXISTS lender_statement_mapping;
