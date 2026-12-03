-- Migration 0114 (owner: Bhushan, task P4-02 of the multi-lender plan): lead-capture connectors and lead scoring.
-- Why: leads from ad platforms and marketplaces (Facebook Lead Ads, Google Ads lead forms, JustDial) were retyped from spreadsheets,
-- hours late, and every new lead looked the same in the list. A connector now receives the platform's signed webhook, the lead is
-- created at once through the ordinary lead create (consent, duplicate check, routing), and every lead carries a 0-100 score with
-- the reasons for it, so telecallers call the best leads first.
--
--   lead.source                 also FACEBOOK, GOOGLE_ADS and JUSTDIAL (every existing value stays allowed).
--   lead_source_connector       one tenant's connector: provider (FACEBOOK, GOOGLE_ADS, JUSTDIAL, GENERIC), a display name, the
--                               signing secret SEALED by the API (AES-256-GCM under a key derived from the deployment secret; the
--                               plain secret is shown once and never returned again; secret_hint is its last four characters), the
--                               field mapping (provider field -> lead field, JSON array), the defaults (branch, product, campaign),
--                               the consent notice version the platform's form shows, active, lock_version. Never deleted. When
--                               the last event came is read from lead_source_event, so an event never bumps the connector's version.
--   lead_source_event           each verified event, once per connector and provider event id (the unique key is the de-duplication):
--                               CREATED with its lead, or REJECTED with the mapping errors (field and issue only, never a value). The
--                               payload kept is MASKED by the API (names, mobile and e-mail masked; unmapped values not kept).
--                               Append-only. An event that fails its signature is never stored.
--   lead.score                  0-100, NULL until scored; lead.score_reasons (JSON array of {code, points, label}) and
--                               lead.score_updated_at. Derived data: the API recomputes it on lead and activity events.
--   lead_touch_row()            replaces touch_row() on lead only: an update that changes the three score columns and nothing else
--                               keeps updated_at and lock_version, so a background rescore never makes a person's edit fail with a
--                               version conflict. Every other update, a no-op one included, is versioned exactly as before.
--   resolve_lead_source_connector(id)  the one way an unauthenticated webhook is tied to a tenant (SECURITY DEFINER, like
--                               resolve_public_entry): an ACTIVE connector's tenant, provider, branch and sealed secret only.
--
-- RLS (app_tenant()) on both tables; dsa_app SELECT, INSERT, UPDATE on lead_source_connector, SELECT and INSERT on lead_source_event,
-- no DELETE. No existing row is rewritten, no grant on an existing table changes. Idempotent.

SET search_path = app, extensions, public;

-- 1. lead.source accepts the ad platforms.
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_source_check;
ALTER TABLE lead ADD CONSTRAINT lead_source_check
  CHECK (source IN ('WALK_IN','PHONE','WEBSITE','REFERRAL','CAMPAIGN','API','OTHER','FACEBOOK','GOOGLE_ADS','JUSTDIAL'));

-- 2. Connectors.
CREATE TABLE IF NOT EXISTS lead_source_connector (
  id                text PRIMARY KEY CHECK (id ~ '^lsc_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id         text NOT NULL REFERENCES tenant(id),
  name              text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 80),
  provider          text NOT NULL CHECK (provider IN ('FACEBOOK','GOOGLE_ADS','JUSTDIAL','GENERIC')),
  -- The sealed secret (base64 of iv, tag and ciphertext), never the secret itself.
  secret_sealed     text NOT NULL CHECK (secret_sealed ~ '^[A-Za-z0-9+/=]+$' AND char_length(secret_sealed) BETWEEN 40 AND 400),
  secret_hint       text NOT NULL CHECK (secret_hint ~ '^[A-Za-z0-9_-]{4}$'),
  field_mapping     jsonb NOT NULL DEFAULT '[]'::jsonb
                    CHECK (jsonb_typeof(field_mapping) = 'array' AND jsonb_array_length(field_mapping) <= 40),
  branch_id         text NOT NULL,
  product_category  text CHECK (product_category IS NULL OR product_category IN ('PL','BL','MSME','LAP','HL','VL','GL','EL','OTHER')),
  campaign          text CHECK (campaign IS NULL OR char_length(campaign) BETWEEN 1 AND 100),
  notice_version    text NOT NULL CHECK (notice_version ~ '^[A-Za-z0-9._-]{2,40}$'),
  active            boolean NOT NULL DEFAULT true,
  lock_version      integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS lead_source_connector_list_idx ON lead_source_connector (tenant_id, created_at DESC, id DESC);
DROP TRIGGER IF EXISTS lead_source_connector_touch ON lead_source_connector;
CREATE TRIGGER lead_source_connector_touch BEFORE UPDATE ON lead_source_connector FOR EACH ROW EXECUTE FUNCTION touch_row();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lead_source_connector'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('lead_source_connector');
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON lead_source_connector TO dsa_app;

-- 3. Events, once each.
CREATE TABLE IF NOT EXISTS lead_source_event (
  id                 text PRIMARY KEY CHECK (id ~ '^lse_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text NOT NULL REFERENCES tenant(id),
  connector_id       text NOT NULL,
  provider_event_id  text NOT NULL CHECK (char_length(provider_event_id) BETWEEN 1 AND 200),
  status             text NOT NULL CHECK (status IN ('CREATED','REJECTED')),
  lead_id            text,
  errors             jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(errors) = 'array'),
  payload            jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  received_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT lead_source_event_once UNIQUE (tenant_id, connector_id, provider_event_id),
  FOREIGN KEY (tenant_id, connector_id) REFERENCES lead_source_connector (tenant_id, id),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES lead (tenant_id, id),
  CONSTRAINT lead_source_event_lead_check CHECK ((status = 'CREATED') = (lead_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS lead_source_event_recent_idx ON lead_source_event (tenant_id, connector_id, received_at DESC, id DESC);
DROP TRIGGER IF EXISTS lead_source_event_append_only ON lead_source_event;
CREATE TRIGGER lead_source_event_append_only BEFORE UPDATE OR DELETE ON lead_source_event
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lead_source_event'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('lead_source_event');
  END IF;
END $$;
GRANT SELECT, INSERT ON lead_source_event TO dsa_app;

-- 4. The score.
ALTER TABLE lead ADD COLUMN IF NOT EXISTS score smallint;
ALTER TABLE lead ADD COLUMN IF NOT EXISTS score_reasons jsonb;
ALTER TABLE lead ADD COLUMN IF NOT EXISTS score_updated_at timestamptz;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_score_check;
ALTER TABLE lead ADD CONSTRAINT lead_score_check
  CHECK ((score IS NULL OR score BETWEEN 0 AND 100)
     AND (score_reasons IS NULL OR jsonb_typeof(score_reasons) = 'array')
     AND ((score IS NULL) = (score_reasons IS NULL)));
CREATE INDEX IF NOT EXISTS lead_score_idx ON lead (tenant_id, score DESC NULLS LAST, created_at DESC, id DESC);

-- 5. A rescore alone is not a new version of the lead.
CREATE OR REPLACE FUNCTION lead_touch_row() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN
  -- Only when the score columns are the only change; any other update (a no-op one included) is versioned as touch_row() does.
  IF (NEW.score, NEW.score_reasons, NEW.score_updated_at) IS DISTINCT FROM (OLD.score, OLD.score_reasons, OLD.score_updated_at)
     AND (to_jsonb(NEW) - ARRAY['score', 'score_reasons', 'score_updated_at'])
       = (to_jsonb(OLD) - ARRAY['score', 'score_reasons', 'score_updated_at']) THEN
    RETURN NEW;
  END IF;
  NEW.updated_at   := now();
  NEW.lock_version := OLD.lock_version + 1;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS lead_touch ON lead;
CREATE TRIGGER lead_touch BEFORE UPDATE ON lead FOR EACH ROW EXECUTE FUNCTION lead_touch_row();

-- 6. The webhook knows only the connector id in its path. This returns an ACTIVE connector's tenant and what the API needs to verify
-- the signature; it never returns another connector's data, nor a mapping or a default.
CREATE OR REPLACE FUNCTION resolve_lead_source_connector(p_connector_id text)
RETURNS TABLE (
  tenant_id text,
  connector_id text,
  provider text,
  branch_id text,
  secret_sealed text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = app, pg_temp
AS $$
  SELECT tenant_id, id, provider, branch_id, secret_sealed
    FROM app.lead_source_connector
   WHERE id = p_connector_id AND active
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION resolve_lead_source_connector(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_lead_source_connector(text) TO dsa_app;
