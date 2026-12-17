-- Rollback migration 0196 (simulated lender emails). WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- DATA LOSS: which queued emails were simulated. Rows written by the simulate screen stay in the queue and become indistinguishable from
-- emails a banking partner really sent, so resolve them in the review queue first.
-- The application must go back to the build before 0196 too: the build after it writes the column.
BEGIN;
SET search_path = app, extensions, public;

ALTER TABLE app.inbound_lender_email DROP CONSTRAINT IF EXISTS inbound_lender_email_simulated_check;
ALTER TABLE app.inbound_lender_email DROP COLUMN IF EXISTS simulated;

COMMIT;
