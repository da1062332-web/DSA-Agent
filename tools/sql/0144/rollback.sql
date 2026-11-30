-- Rollback migration 0144 (post-sanction tracking, task P4-10).
--
-- DESTRUCTIVE. This drops every tracked condition, every OTC/PDD item and every recorded final offer, and it takes
-- the mandate and e-signature state off every sanction. None of that is recoverable from sanction.conditions, which
-- only ever held the letter's wording: an owner, a due date, a status and who cleared it all disappear.
--
-- Take a snapshot first (docs/HOSTED_MIGRATION_RUNBOOK.md) and export the three tables. The guard below refuses to
-- run while any of them holds a row, so a rollback can only be a true undo of an apply nobody has used yet. To roll
-- back after real use, export first and then drop the guard deliberately, with the owner's agreement on the record.
SET search_path = app, extensions, public;

DO $$
DECLARE
  rows_held bigint := 0;
  t text;
  n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['sanction_condition', 'otc_pdd_item', 'sanction_offer'] LOOP
    IF to_regclass('app.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM %I', t) INTO n;
      rows_held := rows_held + n;
    END IF;
  END LOOP;

  IF rows_held > 0 THEN
    RAISE EXCEPTION
      'Refusing to roll back 0144: % row(s) across sanction_condition, otc_pdd_item and sanction_offer would be destroyed. Export them first.',
      rows_held;
  END IF;

  IF to_regclass('app.sanction') IS NOT NULL AND EXISTS (
       SELECT 1 FROM sanction s
       WHERE (to_jsonb(s) ->> 'mandate_status') IS DISTINCT FROM 'NOT_STARTED'
          OR (to_jsonb(s) ->> 'esign_status') IS DISTINCT FROM 'NOT_STARTED'
          OR (to_jsonb(s) ->> 'mandate_reference') IS NOT NULL) THEN
    RAISE EXCEPTION
      'Refusing to roll back 0144: at least one sanction carries mandate or e-signature state that would be lost.';
  END IF;
END $$;

DROP TABLE IF EXISTS sanction_offer;
DROP TABLE IF EXISTS otc_pdd_item;
DROP TABLE IF EXISTS sanction_condition;

ALTER TABLE sanction DROP CONSTRAINT IF EXISTS sanction_esign_completed_check;
ALTER TABLE sanction DROP CONSTRAINT IF EXISTS sanction_esign_status_check;
ALTER TABLE sanction DROP CONSTRAINT IF EXISTS sanction_mandate_status_check;

ALTER TABLE sanction DROP COLUMN IF EXISTS esign_completed_at;
ALTER TABLE sanction DROP COLUMN IF EXISTS esign_status;
ALTER TABLE sanction DROP COLUMN IF EXISTS mandate_reference;
ALTER TABLE sanction DROP COLUMN IF EXISTS mandate_status;
