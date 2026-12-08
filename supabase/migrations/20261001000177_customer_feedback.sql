-- Migration 0177: customer feedback after disbursement (task F-07). Owner: Prathamesh (built by Bhushan; number taken 2026-12-08, the next after
-- 0176; the 0139 the task page names is already used).
-- Why: nothing asked a borrower how the service was. This stores the tenant's switch, one feedback request per disbursed application (sent
-- through messaging a set number of days after disbursement, with a signed single-use link), and the one answer it can receive.
--
-- feedback_setting: one row per tenant. No row reads as OFF, with a delay of 3 days, so nothing is sent until the owner switches it on.
-- feedback_request: one per application (unique). Booked when the application is fully disbursed; it keeps the branch, the RM and the lender
--   of that moment, so the report never has to read another module's tables. Only the sha256 of the link token is stored.
-- feedback_response: at most one per request (unique). A score of 6 or less with a comment starts in the review list (TO_REVIEW) for a person
--   to raise as a complaint or dismiss; any other answer is NONE (a CHECK, not a convention).
--
-- New tables only: RLS, FORCE RLS, tenant policies and GRANTs to dsa_app are here. No permission codes: settings use config.manage, the
-- report report.read, the review complaint.create.
-- Re-runnable: every statement is guarded.

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS feedback_setting (
  tenant_id      text PRIMARY KEY REFERENCES tenant(id),
  enabled        boolean NOT NULL DEFAULT false,
  delay_days     smallint NOT NULL DEFAULT 3 CHECK (delay_days BETWEEN 1 AND 30),
  -- The web app's address the link is built on (an origin, no path), saved by the owner's browser when the switch is turned on.
  link_base_url  text CHECK (link_base_url IS NULL OR link_base_url ~ '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$'),
  lock_version   integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text NOT NULL,
  CONSTRAINT feedback_setting_link_check CHECK (NOT enabled OR link_base_url IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS feedback_request (
  id              text PRIMARY KEY CHECK (id ~ '^fbr_[A-Za-z0-9_-]+$'),
  tenant_id       text NOT NULL REFERENCES tenant(id),
  application_id  text NOT NULL,
  branch_id       text NOT NULL,
  owner_user_id   text NOT NULL,
  lender_id       text,
  status          text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'SENT', 'SKIPPED', 'ANSWERED')),
  disbursed_at    timestamptz NOT NULL,
  scheduled_for   timestamptz NOT NULL,
  expires_at      timestamptz NOT NULL,
  token_hash      text UNIQUE CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  channel         text CHECK (channel IS NULL OR channel IN ('SMS', 'WHATSAPP', 'EMAIL')),
  message_id      text,
  sent_at         timestamptz,
  skip_reason     text CHECK (skip_reason IS NULL OR skip_reason ~ '^[A-Z_]{2,40}$'),
  answered_at     timestamptz,
  lock_version    integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text NOT NULL,
  UNIQUE (tenant_id, id),
  -- One request per disbursed application, whatever happens to it.
  CONSTRAINT feedback_request_application_uq UNIQUE (tenant_id, application_id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES app_user (tenant_id, id),
  CONSTRAINT feedback_request_expiry_check CHECK (expires_at > scheduled_for AND scheduled_for >= disbursed_at),
  -- A sent request has its link and channel; a skipped one says why; an answered one was sent first.
  CONSTRAINT feedback_request_state_check CHECK (
    (status = 'SCHEDULED' AND token_hash IS NULL AND sent_at IS NULL AND skip_reason IS NULL AND answered_at IS NULL)
    OR (status = 'SENT' AND token_hash IS NOT NULL AND channel IS NOT NULL AND sent_at IS NOT NULL AND answered_at IS NULL)
    OR (status = 'SKIPPED' AND token_hash IS NULL AND skip_reason IS NOT NULL AND answered_at IS NULL)
    OR (status = 'ANSWERED' AND token_hash IS NOT NULL AND sent_at IS NOT NULL AND answered_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS feedback_request_status_idx ON feedback_request (tenant_id, status, scheduled_for);

CREATE TABLE IF NOT EXISTS feedback_response (
  id              text PRIMARY KEY CHECK (id ~ '^fbk_[A-Za-z0-9_-]+$'),
  tenant_id       text NOT NULL REFERENCES tenant(id),
  request_id      text NOT NULL,
  score           smallint NOT NULL CHECK (score BETWEEN 0 AND 10),
  comment         text CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 500),
  responded_at    timestamptz NOT NULL,
  review_state    text NOT NULL CHECK (review_state IN ('NONE', 'TO_REVIEW', 'RAISED', 'DISMISSED')),
  complaint_id    text CHECK (complaint_id IS NULL OR complaint_id ~ '^grv_[A-Za-z0-9]+$'),
  review_reason   text CHECK (review_reason IS NULL OR char_length(review_reason) BETWEEN 3 AND 300),
  reviewed_by     text,
  reviewed_at     timestamptz,
  lock_version    integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text NOT NULL,
  UNIQUE (tenant_id, id),
  -- The link is single use: one answer per request.
  CONSTRAINT feedback_response_request_uq UNIQUE (tenant_id, request_id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES feedback_request (tenant_id, id),
  -- Only a low score with a comment is ever reviewed.
  CONSTRAINT feedback_response_review_rule_check CHECK ((review_state = 'NONE') = (score > 6 OR comment IS NULL)),
  -- A decision names who and when; a raised one names its complaint, a dismissed one says why.
  CONSTRAINT feedback_response_decision_check CHECK (
    (review_state IN ('NONE', 'TO_REVIEW') AND reviewed_by IS NULL AND reviewed_at IS NULL AND complaint_id IS NULL AND review_reason IS NULL)
    OR (review_state = 'RAISED' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND complaint_id IS NOT NULL)
    OR (review_state = 'DISMISSED' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL AND complaint_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS feedback_response_review_idx ON feedback_response (tenant_id, review_state, responded_at DESC);
CREATE INDEX IF NOT EXISTS feedback_response_time_idx ON feedback_response (tenant_id, responded_at);

ALTER TABLE feedback_setting ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback_setting FORCE ROW LEVEL SECURITY;
ALTER TABLE feedback_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback_request FORCE ROW LEVEL SECURITY;
ALTER TABLE feedback_response ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback_response FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['feedback_setting', 'feedback_request', 'feedback_response'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = t AND policyname = t || '_tenant_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON app.%I FOR ALL USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())',
        t || '_tenant_isolation', t
      );
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON feedback_setting TO dsa_app;
GRANT SELECT, INSERT, UPDATE ON feedback_request TO dsa_app;
GRANT SELECT, INSERT, UPDATE ON feedback_response TO dsa_app;
