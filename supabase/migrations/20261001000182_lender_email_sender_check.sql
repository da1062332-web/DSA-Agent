-- Migration 0182 (Prathamesh's lane, integrations; built by Dipanshu). Task F-05, lender status from email, after review (2026-12-09).
-- Number taken 2026-12-09: the next free after 0181 (application hold permission). It changes a table of 0178, so it must come after it.
--
-- The webhook signature proves the email provider delivered an email, not who wrote it: anyone can send mail whose From line names a lender's
-- domain. From now on an email moves a case without a person only when DKIM passed for the sender's domain (the provider reports it in the
-- payload), and only to UNDER_PROCESSING or QUERY_RAISED; SANCTIONED and REJECTED always wait for review. This adds:
--   - inbound_lender_email.sender_verified: DKIM passed for the sender's domain, within the lender's rule domain, when the email arrived;
--   - the outcomes SENDER_NOT_VERIFIED and STATUS_NEEDS_REVIEW to the outcome CHECK (the list is 0178's plus these two);
--   - for rows already waiting: a PENDING email marked for automatic apply arrived before this check, so it is sent to review
--     (automatic false, outcome SENDER_NOT_VERIFIED). Applied and rejected rows are history and are not touched.
-- No new table, permission, role or grant. Additive and idempotent.
-- Verify: tools/sql/0182/verify.sql. Rollback: tools/sql/0182/rollback.sql.

SET search_path = app, extensions, public;

ALTER TABLE inbound_lender_email ADD COLUMN IF NOT EXISTS sender_verified boolean NOT NULL DEFAULT false;

ALTER TABLE inbound_lender_email DROP CONSTRAINT IF EXISTS inbound_lender_email_outcome_check;
ALTER TABLE inbound_lender_email ADD CONSTRAINT inbound_lender_email_outcome_check
  CHECK (outcome IN ('APPLIED_AUTOMATICALLY', 'APPLIED_BY_REVIEW', 'REJECTED_BY_REVIEW', 'NO_RULE', 'AMBIGUOUS_RULE', 'NO_REFERENCE',
                     'AMBIGUOUS_REFERENCE', 'NO_STATUS', 'AMBIGUOUS_STATUS', 'NO_CASE', 'NOT_AUTOMATIC', 'SENDER_NOT_VERIFIED',
                     'STATUS_NEEDS_REVIEW', 'ALREADY_IN_STATUS', 'TRANSITION_REFUSED', 'APPLY_FAILED'));

UPDATE inbound_lender_email
   SET automatic = false, outcome = 'SENDER_NOT_VERIFIED', updated_by = 'MIGRATION:0182'
 WHERE state = 'PENDING' AND automatic AND NOT sender_verified;
