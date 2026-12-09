-- Rollback migration 0182 (task F-05 after review). WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- REFUSED, changing nothing, while any row uses one of the two new outcomes: the 0178 CHECK would not take them back. Resolve those emails
-- first (accept or reject them in the review queue), or decide what they should read and update them by hand.
-- DATA LOSS: sender_verified (whether DKIM passed for each email). The application must go back to the build before 0182 too: the build
-- after it writes the column.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.inbound_lender_email WHERE outcome IN ('SENDER_NOT_VERIFIED', 'STATUS_NEEDS_REVIEW')) THEN
    RAISE EXCEPTION 'rollback refused: some lender emails use an outcome 0178 does not know; resolve them first';
  END IF;
END $$;

ALTER TABLE app.inbound_lender_email DROP CONSTRAINT IF EXISTS inbound_lender_email_outcome_check;
ALTER TABLE app.inbound_lender_email ADD CONSTRAINT inbound_lender_email_outcome_check
  CHECK (outcome IN ('APPLIED_AUTOMATICALLY', 'APPLIED_BY_REVIEW', 'REJECTED_BY_REVIEW', 'NO_RULE', 'AMBIGUOUS_RULE', 'NO_REFERENCE',
                     'AMBIGUOUS_REFERENCE', 'NO_STATUS', 'AMBIGUOUS_STATUS', 'NO_CASE', 'NOT_AUTOMATIC', 'ALREADY_IN_STATUS',
                     'TRANSITION_REFUSED', 'APPLY_FAILED'));
ALTER TABLE app.inbound_lender_email DROP COLUMN IF EXISTS sender_verified;

COMMIT;
