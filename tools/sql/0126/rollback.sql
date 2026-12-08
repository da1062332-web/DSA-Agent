-- Rollback migration 0126 (task F-03: a task may link to a lender).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- REFUSED, changing nothing, while any task links to a lender: the narrower check would not hold. Cancel or complete those reminders and
-- delete them by hand first if the rollback is really wanted. The nightly EMPANELMENT_EXPIRY runs this migration booked are cancelled, so a
-- worker without the handler does not fail them; the API books them again when an agreement is added or edited.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.task WHERE linked_type = 'LENDER') THEN
    RAISE EXCEPTION 'rollback refused: tasks link to a lender (lender agreement reminders); remove them first';
  END IF;
END $$;

ALTER TABLE task DROP CONSTRAINT IF EXISTS task_linked_type_check;
ALTER TABLE task ADD CONSTRAINT task_linked_type_check
  CHECK (linked_type IN ('LEAD', 'LOAN_APPLICATION', 'LENDER_CASE'));

UPDATE job_queue SET status = 'CANCELLED' WHERE job_type = 'EMPANELMENT_EXPIRY' AND status = 'PENDING';

COMMIT;
