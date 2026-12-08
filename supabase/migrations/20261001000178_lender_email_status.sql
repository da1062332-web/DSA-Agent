-- Migration 0178 (task F-05, lender status from email; Prathamesh's lane, MOD-INT, built by Dipanshu; number taken 2026-12-08, the next after
-- 0177, which F-07 customer feedback took first: 0130 to 0139 are used up, and the plan's 0138 went to P1-06).
--
-- Many lenders send login confirmations, queries and sanctions by email. lender_case.status_source has allowed EMAIL_PARSED since M-022, but
-- nothing received or read email. Now:
--   lender_email_inbox     one per tenant: the path an email provider's signed inbound webhook posts to, and the SEALED signing secret
--                          (AES-256-GCM under a key derived from the deployment secret; never the secret itself), its last four characters,
--                          and whether it is on.
--   lender_email_rule      one per lender: the sender domain, an optional subject phrase, the pattern of the lender's reference, the words
--                          that mean each status (only UNDER_PROCESSING, QUERY_RAISED, SANCTIONED, REJECTED), and whether a confident match is
--                          applied at once (automatic) or waits for review.
--   inbound_lender_email   one per message (message_id unique per tenant, so the same message twice changes nothing): the sender's domain,
--                          what was parsed (lender, rule, reference, status, matched case), a MASKED excerpt of at most 300 characters, and the
--                          state PENDING / APPLIED / REJECTED with a fixed outcome code. Never the body, never an address.
--   resolve_lender_email_inbox(path)  the one way an unauthenticated call is tied to a tenant (SECURITY DEFINER, like resolve_public_entry
--                          and resolve_lender_api_entry): an ACTIVE inbox's tenant, id and sealed secret only.
-- The verified call itself is kept in inbound_webhook (provider 'lender-email', ids only) and announced as integration.webhook_received.
-- Permissions already exist: integration.read / integration.manage for the inbox and the rules, lender_case.update_status for the queue.
-- RLS (app_tenant()) on the three tables; dsa_app SELECT, INSERT, UPDATE, no DELETE. Additive and idempotent.
-- Verify: tools/sql/0178/verify.sql. Rollback: tools/sql/0178/rollback.sql (data loss: the rules and the review queue).

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS lender_email_inbox (
  id              text PRIMARY KEY CHECK (id ~ '^lei_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id       text NOT NULL REFERENCES tenant(id),
  path_id         text NOT NULL CHECK (path_id ~ '^le_[A-Za-z0-9_-]{32,64}$'),
  secret_sealed   text NOT NULL CHECK (secret_sealed ~ '^[A-Za-z0-9+/=]+$' AND char_length(secret_sealed) BETWEEN 40 AND 400),
  secret_hint     text NOT NULL CHECK (secret_hint ~ '^[A-Za-z0-9_-]{4}$'),
  active          boolean NOT NULL DEFAULT true,
  lock_version    integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id),
  UNIQUE (path_id)
);
DROP TRIGGER IF EXISTS lender_email_inbox_touch ON lender_email_inbox;
CREATE TRIGGER lender_email_inbox_touch BEFORE UPDATE ON lender_email_inbox FOR EACH ROW EXECUTE FUNCTION touch_row();

CREATE TABLE IF NOT EXISTS lender_email_rule (
  id                 text PRIMARY KEY CHECK (id ~ '^ler_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text NOT NULL REFERENCES tenant(id),
  lender_id          text NOT NULL,
  sender_domain      text NOT NULL CHECK (sender_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
                                          AND char_length(sender_domain) BETWEEN 3 AND 253),
  subject_contains   text CHECK (subject_contains IS NULL OR char_length(subject_contains) BETWEEN 2 AND 60),
  reference_pattern  text NOT NULL CHECK (char_length(reference_pattern) BETWEEN 2 AND 100),
  status_words       jsonb NOT NULL CHECK (jsonb_typeof(status_words) = 'object'),
  automatic          boolean NOT NULL DEFAULT false,
  active             boolean NOT NULL DEFAULT true,
  lock_version       integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, lender_id),
  FOREIGN KEY (tenant_id, lender_id) REFERENCES lender (tenant_id, id)
);
-- Every status word maps to a status an email may set (the API checks the same list: LENDER_EMAIL_STATUSES).
CREATE OR REPLACE FUNCTION lender_email_status_words_ok(words jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(words) = 'object'
     AND (SELECT count(*) FROM jsonb_object_keys(words)) BETWEEN 1 AND 30
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_each(words) w
        WHERE jsonb_typeof(w.value) <> 'string'
           OR w.value #>> '{}' NOT IN ('UNDER_PROCESSING', 'QUERY_RAISED', 'SANCTIONED', 'REJECTED')
           OR char_length(w.key) NOT BETWEEN 2 AND 60)
$$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lender_email_rule_status_words_check'
                   AND conrelid = to_regclass('app.lender_email_rule')) THEN
    ALTER TABLE lender_email_rule ADD CONSTRAINT lender_email_rule_status_words_check CHECK (lender_email_status_words_ok(status_words));
  END IF;
END $$;
DROP TRIGGER IF EXISTS lender_email_rule_touch ON lender_email_rule;
CREATE TRIGGER lender_email_rule_touch BEFORE UPDATE ON lender_email_rule FOR EACH ROW EXECUTE FUNCTION touch_row();

CREATE TABLE IF NOT EXISTS inbound_lender_email (
  id                  text PRIMARY KEY CHECK (id ~ '^lme_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id           text NOT NULL REFERENCES tenant(id),
  message_id          text NOT NULL CHECK (char_length(message_id) BETWEEN 1 AND 200),
  inbound_webhook_id  text NOT NULL,
  sender_domain       text NOT NULL CHECK (char_length(sender_domain) BETWEEN 1 AND 253 AND sender_domain !~ '@'),
  lender_id           text,
  rule_id             text,
  parsed_reference    text CHECK (parsed_reference IS NULL OR char_length(parsed_reference) BETWEEN 1 AND 60),
  parsed_status       text CHECK (parsed_status IS NULL OR parsed_status IN ('UNDER_PROCESSING', 'QUERY_RAISED', 'SANCTIONED', 'REJECTED')),
  matched_case_id     text,
  excerpt_masked      text NOT NULL CHECK (char_length(excerpt_masked) <= 400),
  state               text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'APPLIED', 'REJECTED')),
  outcome             text NOT NULL CHECK (outcome IN ('APPLIED_AUTOMATICALLY', 'APPLIED_BY_REVIEW', 'REJECTED_BY_REVIEW', 'NO_RULE',
                                                       'AMBIGUOUS_RULE', 'NO_REFERENCE', 'AMBIGUOUS_REFERENCE', 'NO_STATUS',
                                                       'AMBIGUOUS_STATUS', 'NO_CASE', 'NOT_AUTOMATIC', 'ALREADY_IN_STATUS',
                                                       'TRANSITION_REFUSED', 'APPLY_FAILED')),
  applied_status      text,
  automatic           boolean NOT NULL DEFAULT false,
  resolved_by         text,
  resolved_at         timestamptz,
  received_at         timestamptz NOT NULL DEFAULT now(),
  lock_version        integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, message_id),
  FOREIGN KEY (tenant_id, lender_id) REFERENCES lender (tenant_id, id),
  CHECK ((state = 'PENDING') = (resolved_at IS NULL)),
  CHECK (state <> 'APPLIED' OR (matched_case_id IS NOT NULL AND applied_status IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS inbound_lender_email_queue_idx ON inbound_lender_email (tenant_id, state, received_at DESC, id DESC);
DROP TRIGGER IF EXISTS inbound_lender_email_touch ON inbound_lender_email;
CREATE TRIGGER inbound_lender_email_touch BEFORE UPDATE ON inbound_lender_email FOR EACH ROW EXECUTE FUNCTION touch_row();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lender_email_inbox' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.lender_email_inbox');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lender_email_rule' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.lender_email_rule');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'inbound_lender_email' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.inbound_lender_email');
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON lender_email_inbox, lender_email_rule, inbound_lender_email TO dsa_app;

CREATE OR REPLACE FUNCTION resolve_lender_email_inbox(p_path_id text)
RETURNS TABLE (tenant_id text, inbox_id text, secret_sealed text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = app, pg_temp
AS $$
  SELECT i.tenant_id, i.id, i.secret_sealed
    FROM app.lender_email_inbox i
   WHERE i.path_id = p_path_id AND i.active
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION resolve_lender_email_inbox(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_lender_email_inbox(text) TO dsa_app;
