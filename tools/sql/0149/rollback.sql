-- Rollback migration 0149 (import of a DSA's existing data, F-02).
--
-- Refuses while any batch of the four new targets exists: their records are linked only here, and a rollback that dropped the links
-- would leave every imported partner, application, lender case and opening balance unmarked and impossible to undo. Undo those batches
-- (or accept them as permanent) and delete nothing by hand.
SET search_path = app, extensions, public;

DO $$
DECLARE
  held bigint := 0;
BEGIN
  SELECT count(*) INTO held FROM import_batch
   WHERE target_entity IN ('CONNECTOR', 'APPLICATION', 'LENDER_CASE', 'OPENING_PAYABLE');
  IF held > 0 THEN
    RAISE EXCEPTION 'Refusing to roll back 0149: % import batch(es) of existing data exist and are linked only by import_record_link.', held;
  END IF;
END $$;

DELETE FROM role_permission WHERE permission_code = 'import.undo';
DELETE FROM permission WHERE code = 'import.undo';

DROP FUNCTION IF EXISTS undo_import_record(text, text, text);

-- The unconditional append-only guards come back on the two status-history tables. application_party keeps 0072's
-- application_party_remove_only (a party is marked removed, never deleted); roll back 0164 first to take undo's exception out of it.
-- 0149's own trigger on it, if 0164 has not already dropped it, goes.
DROP TRIGGER IF EXISTS application_party_append_only_import ON application_party;
DROP TRIGGER IF EXISTS application_status_history_append_only_import ON application_status_history;
DROP TRIGGER IF EXISTS lender_case_status_history_append_only_import ON lender_case_status_history;
DROP TRIGGER IF EXISTS application_status_history_append_only ON application_status_history;
DROP TRIGGER IF EXISTS lender_case_status_history_append_only ON lender_case_status_history;
CREATE TRIGGER application_status_history_append_only BEFORE UPDATE OR DELETE ON application_status_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER lender_case_status_history_append_only BEFORE UPDATE OR DELETE ON lender_case_status_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
DROP FUNCTION IF EXISTS forbid_mutation_except_import_undo();

DROP TABLE IF EXISTS import_record_link;

-- The CHECK narrows back to the three targets of 0140; the guard above made sure no row needs the others.
ALTER TABLE import_batch DROP CONSTRAINT IF EXISTS import_batch_target_entity_check;
ALTER TABLE import_batch ADD CONSTRAINT import_batch_target_entity_check
  CHECK (target_entity IN ('LEAD', 'CUSTOMER', 'LENDER_CASE_STATUS'));
