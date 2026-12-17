-- Migration 0196 (task F-05 follow-up, integrations). Simulated lender emails, for testing and demonstration.
-- Number taken 2026-12-17: the next free after 0195 (calling list). It changes a table of 0178, so it must come after it.
--
-- An admin with integration.manage may post a made-up email into the review queue from inside the CRM, so the module can be tested and
-- shown without a mailbox, a relay script or a five-minute poll. Such a row is marked here, so that nobody reading the queue or an audit
-- trail can mistake it for an email a banking partner really sent.
-- A simulated row is always written with sender_verified false and automatic false, so applyInboundEmail skips it and it can never move a
-- case on its own. The CHECK keeps that true for good, rather than trusting every future writer to remember it.
-- No new table, permission, role or grant. Additive and idempotent.
-- Verify: tools/sql/0196/verify.sql. Rollback: tools/sql/0196/rollback.sql.

SET search_path = app, extensions, public;

ALTER TABLE inbound_lender_email ADD COLUMN IF NOT EXISTS simulated boolean NOT NULL DEFAULT false;

ALTER TABLE inbound_lender_email DROP CONSTRAINT IF EXISTS inbound_lender_email_simulated_check;
ALTER TABLE inbound_lender_email ADD CONSTRAINT inbound_lender_email_simulated_check
  CHECK (NOT simulated OR (NOT sender_verified AND NOT automatic));
