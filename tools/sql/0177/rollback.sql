-- Rollback migration 0177 (task F-05, lender status from email).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- DATA LOSS: dropping the tables discards every lender's email rule, the tenant inbox (its path and sealed secret) and the review queue with its
-- parsed fields. Case statuses already applied from email stay: they are in lender_case and lender_case_status_history (status source
-- EMAIL_PARSED), which this does not touch, and the verified calls stay in inbound_webhook (append-only).
--
-- REFUSED, changing nothing, while any inbox is on: switch it off first (PUT /v1/lender-email/inbox with active false) and turn off the
-- forwarding at the email provider, so no provider keeps posting to a path that is about to disappear.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('app.lender_email_inbox') IS NOT NULL AND EXISTS (SELECT 1 FROM app.lender_email_inbox WHERE active) THEN
    RAISE EXCEPTION 'rollback refused: a lender email inbox is still on; switch it off first';
  END IF;
END $$;

DROP FUNCTION IF EXISTS app.resolve_lender_email_inbox(text);
DROP TABLE IF EXISTS app.inbound_lender_email;
DROP TABLE IF EXISTS app.lender_email_rule;
DROP TABLE IF EXISTS app.lender_email_inbox;
DROP FUNCTION IF EXISTS app.lender_email_status_words_ok(jsonb);

COMMIT;
