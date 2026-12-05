-- Rollback migration 0143 (lender fee tracking, task P4-09).
--
-- DESTRUCTIVE. This drops every recorded lender fee: the amount, the lender's receipt reference, the date it was
-- paid and who recorded it. None of it exists anywhere else — lender_case has no fee fields, which is why 0143 was
-- written — so a dropped row is gone, and a fee is exactly the kind of record a lender or a borrower later disputes.
--
-- Take a snapshot first (docs/HOSTED_MIGRATION_RUNBOOK.md) and export the table. The guard below refuses to run
-- while it holds a row, so a rollback can only be a true undo of an apply nobody has used yet. To roll back after
-- real use, export first and then drop the guard deliberately, with the owner's agreement on the record.
SET search_path = app, extensions, public;

DO $$
DECLARE
  rows_held bigint := 0;
BEGIN
  IF to_regclass('app.lender_fee_record') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM lender_fee_record' INTO rows_held;
  END IF;

  IF rows_held > 0 THEN
    RAISE EXCEPTION
      'Refusing to roll back 0143: % lender fee record(s) would be destroyed, and they exist nowhere else. Export them first.',
      rows_held;
  END IF;
END $$;

-- The indexes, the policy and the touch trigger go with the table.
DROP TABLE IF EXISTS lender_fee_record;
