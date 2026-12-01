-- Migration 0135 (owner: Prathamesh, task P4-08 of the multi-lender plan): stage-event SMS and email, drip campaigns. Not applied to hosted.
-- Why: customers should be told what happens at each stage, legally, without anyone clicking. In India a commercial SMS needs the template's
-- DLT registration; an email needs a subject; and a short drip of reminders for an unresponsive lead needs somewhere to keep its steps and who
-- is in it. Nothing is sent unless a tenant switches stage messages on and holds an approved template.
--
-- What it does (additive; no row is read, changed or removed except one function body, replaced to guard one more column):
--   1. message_template: dlt_entity_id and dlt_template_id (the DLT registration of an SMS template) and subject (an email's subject line).
--      The immutability guard of an APPROVED template now also protects `subject`, because the subject is part of what the customer reads
--      (the DLT ids may still be set later: a registration is not the text). Existing rows have all three NULL.
--   2. drip_campaign, drip_step, drip_enrolment: the campaign, its 1 to 7 steps (a delay, a channel, a template code) and who is enrolled.
--      A campaign's steps are replaced as a set while it is a DRAFT (so dsa_app may DELETE drip_step rows and nothing else); enrolments are
--      history and are never deleted. Tenant row-level security on all three. One enrolment per subject per campaign at a time, and one per
--      entry event (the unique key is what makes a redelivered event enrol nobody twice).
--   3. feature_flag 'messaging.stage_events' (TENANT scope, off by default): automatic stage messages are sent only for a tenant that has
--      switched this on with a tenant_feature_flag row.
--
-- Idempotent: a second run changes nothing. Apply it BEFORE the application code of P4-08 is deployed (the API reads these tables and the flag).

SET search_path = app, extensions, public;

-- 1. message_template ----------------------------------------------------------------------------------------------------------------
ALTER TABLE message_template ADD COLUMN IF NOT EXISTS dlt_entity_id text;
ALTER TABLE message_template ADD COLUMN IF NOT EXISTS dlt_template_id text;
ALTER TABLE message_template ADD COLUMN IF NOT EXISTS subject text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.message_template'::regclass AND conname = 'message_template_dlt_entity_id_check') THEN
    ALTER TABLE message_template ADD CONSTRAINT message_template_dlt_entity_id_check
      CHECK (dlt_entity_id IS NULL OR dlt_entity_id ~ '^[A-Za-z0-9]{8,40}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.message_template'::regclass AND conname = 'message_template_dlt_template_id_check') THEN
    ALTER TABLE message_template ADD CONSTRAINT message_template_dlt_template_id_check
      CHECK (dlt_template_id IS NULL OR dlt_template_id ~ '^[A-Za-z0-9]{8,40}$');
  END IF;
  -- One line: a line break in a subject is how a header is smuggled into an email.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.message_template'::regclass AND conname = 'message_template_subject_check') THEN
    ALTER TABLE message_template ADD CONSTRAINT message_template_subject_check
      CHECK (subject IS NULL OR (char_length(subject) BETWEEN 1 AND 200 AND subject !~ '[\r\n]'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION message_template_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'APPROVED' THEN
    IF NEW.body IS DISTINCT FROM OLD.body OR NEW.variables IS DISTINCT FROM OLD.variables OR NEW.code IS DISTINCT FROM OLD.code
       OR NEW.subject IS DISTINCT FROM OLD.subject THEN
      RAISE EXCEPTION 'Approved template % version % is immutable; create a new version to modify content', OLD.code, OLD.version USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 2. Drip campaigns ------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drip_campaign (
  id                    text PRIMARY KEY CHECK (id ~ '^drp_[A-Za-z0-9_-]+$'),
  tenant_id             text NOT NULL REFERENCES tenant(id),
  code                  text NOT NULL CHECK (code ~ '^[a-z0-9._-]{3,50}$'),
  name                  text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  status                text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED')),
  entry_event_type      text NOT NULL CHECK (entry_event_type IN ('lead.created')),
  -- A customer who withdraws consent or opts out always stops a campaign; these two are the rest of the stop conditions.
  stop_on_reply         boolean NOT NULL DEFAULT true,
  stop_on_stage_change  boolean NOT NULL DEFAULT true,
  lock_version          integer NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  created_by            text NOT NULL,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS drip_step (
  id             text PRIMARY KEY CHECK (id ~ '^dst_[A-Za-z0-9_-]+$'),
  tenant_id      text NOT NULL REFERENCES tenant(id),
  campaign_id    text NOT NULL,
  position       smallint NOT NULL CHECK (position BETWEEN 1 AND 7),
  -- Minutes after the previous step was sent (after the enrolment, for step 1). At most 7 days; the sum over a campaign is checked by the API.
  delay_minutes  integer NOT NULL CHECK (delay_minutes BETWEEN 0 AND 10080),
  channel        text NOT NULL CHECK (channel IN ('EMAIL', 'SMS', 'WHATSAPP')),
  template_code  text NOT NULL CHECK (template_code ~ '^[a-z0-9._-]{3,50}$'),
  UNIQUE (tenant_id, campaign_id, position),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES drip_campaign (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS drip_enrolment (
  id                    text PRIMARY KEY CHECK (id ~ '^dre_[A-Za-z0-9_-]+$'),
  tenant_id             text NOT NULL REFERENCES tenant(id),
  campaign_id           text NOT NULL,
  subject_type          text NOT NULL CHECK (subject_type IN ('LEAD')),
  subject_id            text NOT NULL,
  entry_event_id        text NOT NULL,
  status                text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'STOPPED')),
  stop_reason           text CHECK (stop_reason IN ('REPLIED', 'OPTED_OUT', 'CONSENT_WITHDRAWN', 'STAGE_CHANGED', 'CAMPAIGN_PAUSED', 'NO_CONTACT', 'STEP_UNAVAILABLE')),
  next_step_position    smallint CHECK (next_step_position BETWEEN 1 AND 7),
  next_run_at           timestamptz,
  -- The lead's state when it was enrolled: a different state later is a stage change.
  enrolled_state        text NOT NULL,
  reschedules           smallint NOT NULL DEFAULT 0 CHECK (reschedules >= 0),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  finished_at           timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, campaign_id, entry_event_id),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES drip_campaign (tenant_id, id),
  CONSTRAINT drip_enrolment_stopped_has_reason CHECK ((status = 'STOPPED') = (stop_reason IS NOT NULL)),
  CONSTRAINT drip_enrolment_active_not_finished CHECK ((status = 'ACTIVE') = (finished_at IS NULL)),
  CONSTRAINT drip_enrolment_active_has_next CHECK (status <> 'ACTIVE' OR (next_step_position IS NOT NULL AND next_run_at IS NOT NULL))
);
-- One live enrolment per subject per campaign.
CREATE UNIQUE INDEX IF NOT EXISTS drip_enrolment_one_active
  ON drip_enrolment (tenant_id, campaign_id, subject_type, subject_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS drip_enrolment_subject_idx ON drip_enrolment (tenant_id, subject_type, subject_id, created_at DESC);
CREATE INDEX IF NOT EXISTS drip_enrolment_campaign_idx ON drip_enrolment (tenant_id, campaign_id, created_at DESC, id DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'drip_campaign_touch' AND NOT tgisinternal) THEN
    CREATE TRIGGER drip_campaign_touch BEFORE UPDATE ON drip_campaign FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'drip_campaign_no_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER drip_campaign_no_delete BEFORE DELETE ON drip_campaign FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'drip_enrolment_no_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER drip_enrolment_no_delete BEFORE DELETE ON drip_enrolment FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
  END IF;
END $$;

-- Row-level security (tenant_id = app_tenant()). enable_tenant_rls creates the policy, so skip a table that already has it.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['drip_campaign', 'drip_step', 'drip_enrolment'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CALL enable_tenant_rls(%L)', 'app.' || t);
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON drip_campaign, drip_enrolment TO dsa_app;
-- A draft campaign's steps are replaced as a set, so this one table may delete (nothing else may).
GRANT SELECT, INSERT, UPDATE, DELETE ON drip_step TO dsa_app;

-- 3. The tenant switch for automatic stage messages ----------------------------------------------------------------------------------
INSERT INTO feature_flag (key, scope, value, owner, remove_by, description, updated_by)
VALUES ('messaging.stage_events', 'TENANT', false, 'Prathamesh', NULL,
        'MOD-MSG: send the stage messages (lead created, application logged in, query raised, sanctioned, rejected, disbursed) automatically.',
        'SYSTEM:migration')
ON CONFLICT (key, scope) DO NOTHING;
