-- Migration 0132 (owner: Prathamesh, task P3-03 of the multi-lender plan): WhatsApp provider and templates. Not applied to hosted.
-- Why: customers get loan updates on WhatsApp through a real provider. That needs the provider's approval of each template to be recorded, a
-- read receipt, the customer's reply, and a STOP reply that stops further messages. Four things in the messaging tables stop that today:
--   * message_template has no provider-approval state (a template is only DRAFT or APPROVED inside the CRM);
--   * message.status has no READ, and a reply cannot be stored: template_version_id is NOT NULL and there is no text column;
--   * an opt-out was only an in-memory set, so no database ever said "this number must not be messaged".
--
-- What it does (all additive, nothing is dropped or retyped):
--   1. message_template: provider_status (NOT_SUBMITTED, PENDING, APPROVED, REJECTED; existing rows are NOT_SUBMITTED), provider_status_reason,
--      provider_status_at. The immutability trigger guards only body, variables and code, so these may change after approval.
--   2. message: the status CHECK also accepts READ (the list is READ from the existing constraint and READ appended, never retyped); an INBOUND
--      message has no template, so template_version_id becomes nullable with a CHECK that an OUTBOUND message still has one; body_redacted holds
--      the redacted text of a reply (at most 1000 characters, INBOUND only).
--   3. message_opt_out: one row per (tenant, channel, recipient hash) that must not be messaged. Append-only, row-level security, dsa_app can
--      SELECT and INSERT only. There is no way to lift an opt-out in this task (START is not handled).
--
-- Idempotent: a second run changes nothing. It refuses, and changes nothing, when it cannot find exactly one CHECK on message.status or does
-- not understand the list it finds.
-- Apply it BEFORE the application code of P3-03 is deployed: the API reads provider_status and message_opt_out and writes READ and replies.

SET search_path = app, extensions, public;

-- 1. message_template: the provider's approval state --------------------------------------------------------------------------------
ALTER TABLE message_template ADD COLUMN IF NOT EXISTS provider_status text NOT NULL DEFAULT 'NOT_SUBMITTED';
ALTER TABLE message_template ADD COLUMN IF NOT EXISTS provider_status_reason text;
ALTER TABLE message_template ADD COLUMN IF NOT EXISTS provider_status_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.message_template'::regclass AND conname = 'message_template_provider_status_check') THEN
    ALTER TABLE message_template ADD CONSTRAINT message_template_provider_status_check
      CHECK (provider_status IN ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.message_template'::regclass AND conname = 'message_template_provider_status_reason_check') THEN
    ALTER TABLE message_template ADD CONSTRAINT message_template_provider_status_reason_check
      CHECK (provider_status_reason IS NULL OR char_length(provider_status_reason) BETWEEN 1 AND 300);
  END IF;
END $$;

-- 2. message: READ, and a reply that has no template ---------------------------------------------------------------------------------
DO $$
DECLARE
  v_found  integer;
  v_name   text;
  v_def    text;
  v_values text[];
BEGIN
  SELECT count(*), min(k.conname::text), min(pg_get_constraintdef(k.oid))
    INTO v_found, v_name, v_def
    FROM pg_constraint k
   WHERE k.conrelid = 'app.message'::regclass
     AND k.contype = 'c'
     AND pg_get_constraintdef(k.oid) LIKE '%status%'
     AND pg_get_constraintdef(k.oid) LIKE '%BLOCKED%';
  IF v_found <> 1 THEN
    RAISE EXCEPTION 'migration 0132 refused: expected exactly one CHECK on app.message.status, found %', v_found;
  END IF;

  IF v_def NOT LIKE '%''READ''%' THEN
    SELECT array_agg(m[1] ORDER BY n)
      INTO v_values
      FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
    IF v_values IS NULL
       OR NOT (v_values @> ARRAY['BLOCKED', 'SENT', 'DELIVERED'])
       OR EXISTS (SELECT 1 FROM unnest(v_values) AS v WHERE v !~ '^[A-Z_]+$') THEN
      RAISE EXCEPTION 'migration 0132 refused: the status list of constraint % is not the expected list of quoted names', v_name;
    END IF;
    EXECUTE format('ALTER TABLE app.message DROP CONSTRAINT %I', v_name);
    EXECUTE format(
      'ALTER TABLE app.message ADD CONSTRAINT %I CHECK (status IN (%s))',
      v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.ord)
         FROM unnest(v_values || 'READ'::text) WITH ORDINALITY AS u(v, ord))
    );
  END IF;
END $$;

ALTER TABLE message ALTER COLUMN template_version_id DROP NOT NULL;
ALTER TABLE message ADD COLUMN IF NOT EXISTS body_redacted text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.message'::regclass AND conname = 'message_outbound_has_template_check') THEN
    ALTER TABLE message ADD CONSTRAINT message_outbound_has_template_check
      CHECK (direction <> 'OUTBOUND' OR template_version_id IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.message'::regclass AND conname = 'message_body_redacted_check') THEN
    ALTER TABLE message ADD CONSTRAINT message_body_redacted_check
      CHECK (body_redacted IS NULL OR (direction = 'INBOUND' AND char_length(body_redacted) <= 1000));
  END IF;
END $$;

-- 3. message_opt_out ------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS message_opt_out (
  id                 text PRIMARY KEY,
  tenant_id          text NOT NULL REFERENCES tenant(id),
  channel            text NOT NULL CHECK (channel IN ('EMAIL', 'SMS', 'WHATSAPP')),
  recipient_hash     text NOT NULL CHECK (char_length(recipient_hash) = 64),
  source             text NOT NULL CHECK (source IN ('REPLY_STOP')),
  provider_event_id  text CHECK (provider_event_id IS NULL OR char_length(provider_event_id) BETWEEN 1 AND 200),
  subject_type       text CHECK (subject_type IS NULL OR subject_type IN ('LEAD', 'CUSTOMER', 'LOAN_APPLICATION')),
  subject_id         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel, recipient_hash),
  CHECK ((subject_type IS NULL) = (subject_id IS NULL))
);

-- An opt-out is a record of what the customer said: it is never rewritten or removed.
CREATE OR REPLACE TRIGGER message_opt_out_no_mutation
  BEFORE UPDATE OR DELETE ON message_opt_out FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Row-level security (tenant_id = app_tenant()). enable_tenant_rls creates the policy, so skip a table that already has it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'message_opt_out' AND policyname = 'tenant_isolation') THEN
    EXECUTE format('CALL enable_tenant_rls(%L)', 'app.message_opt_out');
  END IF;
END $$;

GRANT SELECT, INSERT ON message_opt_out TO dsa_app;
