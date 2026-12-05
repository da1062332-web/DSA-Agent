-- Migration 0117 (owner: Bhushan, task P4-14 telephony dialler). Click-to-call from a lead or a customer, the provider's signed
-- callback, missed-call and IVR leads, and recordings opened through a short-lived link. Additive only: three new tables, one widened
-- CHECK, two permission codes and their role grants, one resolver function. No existing row is rewritten.
--
--   1. telephony_agent_number   the phone each user takes calls on (one per user). Written by an administrator in Settings > Telephony.
--                               The number is S2: it is returned masked and never logged.
--   2. telephony_call           one row per call: who, on which lead or customer, the provider's call id, the state the provider
--                               reported, the times and duration, the CALL activity written for it, the lead a missed call made, and
--                               the provider's recording reference (never returned; a recording opens through a short-lived link).
--                               The customer's number is kept masked only.
--   3. telephony_call_event     the provider events applied, once each: the same callback twice changes nothing the second time.
--   4. consent_record.purpose   gains CALL_RECORDING (a call is recorded only with it). Found by its definition, as 0130 and 0133 do.
--   5. permissions              telephony.call (Telecaller, RM, Branch manager) and call_recording.read (Branch manager, Team manager,
--                               Compliance), as seeds/demo/platform.ts ROLE_GRANTS_M117 lists them.
--   6. resolve_telephony_entry  ties an unauthenticated provider callback to its tenant (SECURITY DEFINER, like resolve_lender_api_entry).
--                               It returns only an ACTIVE TELEPHONY.CALL connection; the signing secret stays in the vault.
--
-- Idempotent: tables and indexes use IF NOT EXISTS, constraints are found before they are replaced, grants use ON CONFLICT DO NOTHING.
-- Apply it BEFORE the application code of P4-14 is deployed.

SET search_path = app, extensions, public;

-- 1. Agent numbers ------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telephony_agent_number (
  id            text PRIMARY KEY CHECK (id ~ '^tan_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id     text NOT NULL REFERENCES tenant(id),
  user_id       text NOT NULL,
  phone_e164    text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  status        text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  lock_version  integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT telephony_agent_number_one_per_user UNIQUE (tenant_id, user_id)
);
-- Two active users never share a phone: a callback for that phone would not know whose call it was.
CREATE UNIQUE INDEX IF NOT EXISTS telephony_agent_number_phone_active_uq
  ON telephony_agent_number (tenant_id, phone_e164) WHERE status = 'ACTIVE';
DROP TRIGGER IF EXISTS telephony_agent_number_touch ON telephony_agent_number;
CREATE TRIGGER telephony_agent_number_touch BEFORE UPDATE ON telephony_agent_number
  FOR EACH ROW EXECUTE FUNCTION touch_row();

-- 2. Calls ----------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telephony_call (
  id                      text PRIMARY KEY CHECK (id ~ '^tcl_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id               text NOT NULL REFERENCES tenant(id),
  direction               text NOT NULL CHECK (direction IN ('OUTBOUND','INBOUND','MISSED')),
  provider                text NOT NULL CHECK (provider ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  connection_id           text NOT NULL,
  provider_call_id        text CHECK (provider_call_id IS NULL OR char_length(provider_call_id) BETWEEN 1 AND 200),
  agent_user_id           text,
  subject_type            text CHECK (subject_type IN ('LEAD','CUSTOMER')),
  subject_id              text,
  -- Masked only ("+91 ******0001"); the full number is read from the lead or customer when a call is placed and never stored here.
  agent_number_masked     text CHECK (agent_number_masked IS NULL OR agent_number_masked !~ '[0-9]{5,}'),
  customer_number_masked  text CHECK (customer_number_masked IS NULL OR customer_number_masked !~ '[0-9]{5,}'),
  status                  text NOT NULL DEFAULT 'INITIATED'
                          CHECK (status IN ('INITIATED','RINGING','IN_PROGRESS','COMPLETED','NO_ANSWER','BUSY','FAILED','CANCELLED')),
  outcome_code            text CHECK (outcome_code IS NULL OR outcome_code IN ('CONNECTED','NO_ANSWER','BUSY','SWITCHED_OFF','WRONG_NUMBER',
                                                                               'CALLBACK_REQUESTED','NOT_INTERESTED','INTERESTED','OTHER')),
  record_requested        boolean NOT NULL DEFAULT false,
  recording_ref           text CHECK (recording_ref IS NULL OR char_length(recording_ref) BETWEEN 1 AND 2000),
  started_at              timestamptz,
  answered_at             timestamptz,
  ended_at                timestamptz,
  duration_s              integer CHECK (duration_s IS NULL OR duration_s BETWEEN 0 AND 86400),
  activity_id             text,
  lead_id                 text,
  lock_version            integer NOT NULL DEFAULT 0,
  created_at              timestamptz NOT NULL DEFAULT now(),
  created_by              text NOT NULL,
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT telephony_call_subject_check CHECK ((subject_type IS NULL) = (subject_id IS NULL)),
  -- A call we place always has an agent and a subject; a missed or inbound call may have neither until it is matched.
  CONSTRAINT telephony_call_outbound_check
    CHECK (direction <> 'OUTBOUND' OR (agent_user_id IS NOT NULL AND subject_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS telephony_call_provider_call_uq
  ON telephony_call (tenant_id, connection_id, provider_call_id) WHERE provider_call_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS telephony_call_subject_idx ON telephony_call (tenant_id, subject_type, subject_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS telephony_call_agent_idx ON telephony_call (tenant_id, agent_user_id, created_at DESC);
DROP TRIGGER IF EXISTS telephony_call_touch ON telephony_call;
CREATE TRIGGER telephony_call_touch BEFORE UPDATE ON telephony_call
  FOR EACH ROW EXECUTE FUNCTION touch_row();

-- 3. Provider events, applied once each ------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telephony_call_event (
  id                 text PRIMARY KEY CHECK (id ~ '^tce_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text NOT NULL REFERENCES tenant(id),
  connection_id      text NOT NULL,
  provider_event_id  text NOT NULL CHECK (char_length(provider_event_id) BETWEEN 1 AND 200),
  kind               text NOT NULL CHECK (kind IN ('CALL_STATUS','MISSED_CALL','IVR')),
  call_id            text,
  status             text NOT NULL,
  received_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT telephony_call_event_once UNIQUE (tenant_id, connection_id, provider_event_id)
);
CREATE INDEX IF NOT EXISTS telephony_call_event_call_idx ON telephony_call_event (tenant_id, call_id);
DROP TRIGGER IF EXISTS telephony_call_event_append_only ON telephony_call_event;
CREATE TRIGGER telephony_call_event_append_only BEFORE UPDATE OR DELETE ON telephony_call_event
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['telephony_agent_number', 'telephony_call', 'telephony_call_event'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = t AND policyname = 'tenant_isolation') THEN
      CALL enable_tenant_rls(t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON telephony_agent_number TO dsa_app;
GRANT SELECT, INSERT, UPDATE ON telephony_call TO dsa_app;
GRANT SELECT, INSERT ON telephony_call_event TO dsa_app;

-- 4. consent_record.purpose gains CALL_RECORDING ------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_name   text;
  v_def    text;
  v_values text[];
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO v_name, v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%''CONTACT''%' AND pg_get_constraintdef(c.oid) LIKE '%''MARKETING''%'
     AND pg_get_constraintdef(c.oid) NOT LIKE '%purpose_target%';
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Migration 0117: the consent_record purpose check was not found';
  END IF;
  SELECT array_agg(m[1] ORDER BY n) INTO v_values FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
  IF v_values IS NULL OR NOT (v_values @> ARRAY['CONTACT', 'MARKETING'])
     OR EXISTS (SELECT 1 FROM unnest(v_values) v WHERE v !~ '^[A-Z_]+$') THEN
    RAISE EXCEPTION 'Migration 0117: the purpose list of % is not a list of quoted names', v_name;
  END IF;
  IF NOT ('CALL_RECORDING' = ANY (v_values)) THEN
    EXECUTE format('ALTER TABLE app.consent_record DROP CONSTRAINT %I', v_name);
    EXECUTE format('ALTER TABLE app.consent_record ADD CONSTRAINT %I CHECK (purpose IN (%s))', v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.o) FROM unnest(v_values || 'CALL_RECORDING'::text) WITH ORDINALITY AS u(v, o)));
  END IF;
END $$;

-- 5. Permissions and role grants ----------------------------------------------------------------------------------------------------------
INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('telephony.call', 'Place a call to a lead or customer through the dialler', 'M-117'),
  ('call_recording.read', 'Open the recording of a call through a short-lived link', 'M-117')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-SALES-EXEC',  'telephony.call'),
    ('ROLE-RM',          'telephony.call'),
    ('ROLE-BRANCH-MGR',  'telephony.call'),
    ('ROLE-BRANCH-MGR',  'call_recording.read'),
    ('ROLE-TEAM-MGR',    'call_recording.read'),
    ('ROLE-COMPLIANCE',  'call_recording.read')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
ON CONFLICT DO NOTHING;

-- 6. The callback resolver ----------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION resolve_telephony_entry(p_connection_id text)
RETURNS TABLE (tenant_id text, connection_id text, provider text, environment text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = app, pg_temp
AS $$
  SELECT c.tenant_id, c.id, c.provider, c.environment
  FROM app.integration_connection c
  WHERE c.id = p_connection_id
    AND c.capability = 'TELEPHONY.CALL'
    AND c.status = 'ACTIVE'
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION resolve_telephony_entry(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_telephony_entry(text) TO dsa_app;
