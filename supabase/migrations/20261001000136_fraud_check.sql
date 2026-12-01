-- Migration 0136 (owner: Prathamesh, task P4-16 of the multi-lender plan): the fraud and risk check. Not applied to hosted.
-- Why: submitting a fraudulent case to a lender damages the DSA's empanelment. Before a file goes to a bank the application is checked: the same
-- mobile, e-mail, PAN or address on several applications within 30 days, an applicant or employer on the negative list, a name that does not match
-- the KYC result, and (when the tenant has connected one) a fraud vendor. A HIGH result puts the application on hold with the reason; a person with
-- the right may override it, and must say why.
--
-- What it does (additive; nothing is read, changed or removed):
--   1. negative_list: the people and employers a tenant will not take on. A key is kept only as a keyed hash (HMAC-SHA-256, the same blind index the
--      customer and lead tables use), with a masked form to show on screen; a raw mobile number, e-mail address or PAN is never stored. Entries are
--      switched off, never deleted.
--   2. fraud_check: one row per check of an application: the band (LOW, MEDIUM, HIGH), the hits with their reasons, what the vendor said, whether the
--      application was put on hold, and the override (who, when, why). A check is history: only the override can be written to it, once.
--   3. The permission codes fraud.read and fraud.override and who holds them.
--   4. Two indexes on other tables that the 30-day look-back needs (loan_application by customer and date, customer_address by pincode). Additive.
--
-- Idempotent: a second run changes nothing. Apply it BEFORE the application code of P4-16 is deployed.

SET search_path = app, extensions, public;

-- 1. The negative list ------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS negative_list (
  id             text PRIMARY KEY CHECK (id ~ '^nlt_[A-Za-z0-9_-]+$'),
  tenant_id      text NOT NULL REFERENCES tenant(id),
  kind           text NOT NULL CHECK (kind IN ('MOBILE', 'EMAIL', 'PAN', 'EMPLOYER')),
  -- HMAC-SHA-256 under the tenant's own key: the mobile and e-mail kinds match customer_contact_point.value_hash, PAN matches
  -- customer_identity.pan_hash, EMPLOYER is the hash of the normalised name. Never the value itself.
  match_key      bytea NOT NULL CHECK (octet_length(match_key) = 32),
  -- What a person sees: a masked mobile, e-mail or PAN, or the employer's name. The database itself refuses anything shaped like a PAN or a long
  -- digit run, so a raw identifier cannot be stored here by mistake.
  display_hint   text NOT NULL CHECK (char_length(display_hint) BETWEEN 1 AND 120 AND display_hint !~ '[0-9]{9,}' AND display_hint !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'),
  reason         text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  source         text NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'INDUSTRY_LIST')),
  active         boolean NOT NULL DEFAULT true,
  deactivated_at     timestamptz,
  deactivated_by     text,
  deactivated_reason text CHECK (deactivated_reason IS NULL OR char_length(deactivated_reason) BETWEEN 3 AND 300),
  lock_version   integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text NOT NULL,
  UNIQUE (tenant_id, id),
  -- One row per key: adding a switched-off key again switches that row on, so its history is one place.
  UNIQUE (tenant_id, kind, match_key),
  CONSTRAINT negative_list_deactivation_complete CHECK (
    active = (deactivated_at IS NULL)
    AND (deactivated_at IS NULL) = (deactivated_by IS NULL)
    AND (deactivated_at IS NULL) = (deactivated_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS negative_list_active_idx ON negative_list (tenant_id, active, created_at DESC, id DESC);

-- 2. The fraud check -------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fraud_check (
  id               text PRIMARY KEY CHECK (id ~ '^frc_[A-Za-z0-9_-]+$'),
  tenant_id        text NOT NULL REFERENCES tenant(id),
  application_id   text NOT NULL,
  customer_id      text NOT NULL,
  -- Who started it: a person (MANUAL), the application reaching a stage (STAGE), or the retry of a vendor that did not answer (RETRY).
  trigger          text NOT NULL CHECK (trigger IN ('MANUAL', 'STAGE', 'RETRY')),
  -- VENDOR_ERROR: the vendor is connected but did not give an answer. Such a check is never a pass (see fraud_check_error_is_not_a_pass).
  status           text NOT NULL CHECK (status IN ('COMPLETE', 'VENDOR_ERROR')),
  band             text NOT NULL CHECK (band IN ('LOW', 'MEDIUM', 'HIGH')),
  internal_band    text NOT NULL CHECK (internal_band IN ('LOW', 'MEDIUM', 'HIGH')),
  vendor_status    text NOT NULL CHECK (vendor_status IN ('NOT_CONFIGURED', 'NO_CONSENT', 'OK', 'ERROR')),
  vendor_provider  text CHECK (vendor_provider IS NULL OR vendor_provider ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  vendor_band      text CHECK (vendor_band IS NULL OR vendor_band IN ('LOW', 'MEDIUM', 'HIGH')),
  vendor_reference text CHECK (vendor_reference IS NULL OR vendor_reference ~ '^[A-Za-z0-9._:/-]{1,100}$'),
  -- The hits, each {code, severity, reason, count?}: a closed set of codes and sentences the API builds, never text a person or a vendor typed.
  hits             jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hits) = 'array' AND jsonb_array_length(hits) <= 30),
  -- sha256 of the sorted hit identities: a later check with the same signature as an overridden one is not held again.
  signature        text NOT NULL CHECK (signature ~ '^[0-9a-f]{64}$'),
  hold_applied     boolean NOT NULL DEFAULT false,
  suppressed_by_check_id text,
  checked_at       timestamptz NOT NULL,
  override_reason  text CHECK (override_reason IS NULL OR char_length(override_reason) BETWEEN 5 AND 500),
  overridden_by    text,
  overridden_at    timestamptz,
  lock_version     integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       text NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id),
  FOREIGN KEY (tenant_id, suppressed_by_check_id) REFERENCES fraud_check (tenant_id, id),
  CONSTRAINT fraud_check_override_complete CHECK (
    (override_reason IS NULL) = (overridden_at IS NULL) AND (overridden_at IS NULL) = (overridden_by IS NULL)),
  -- Only a HIGH check can be overridden: nothing else puts a hold.
  CONSTRAINT fraud_check_override_only_high CHECK (override_reason IS NULL OR band = 'HIGH'),
  CONSTRAINT fraud_check_vendor_band_only_when_ok CHECK ((vendor_status = 'OK') = (vendor_band IS NOT NULL)),
  CONSTRAINT fraud_check_vendor_error_matches_status CHECK ((status = 'VENDOR_ERROR') = (vendor_status = 'ERROR')),
  -- A vendor that did not answer is never a pass: the band is at least MEDIUM.
  CONSTRAINT fraud_check_error_is_not_a_pass CHECK (vendor_status <> 'ERROR' OR band IN ('MEDIUM', 'HIGH')),
  -- The band is the worst of the internal band and the vendor's.
  CONSTRAINT fraud_check_band_is_the_worst CHECK (
    (CASE band WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END) >=
      greatest(CASE internal_band WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END,
               CASE vendor_band WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END)),
  CONSTRAINT fraud_check_hold_only_high CHECK (NOT hold_applied OR band = 'HIGH')
);
CREATE INDEX IF NOT EXISTS fraud_check_application_idx ON fraud_check (tenant_id, application_id, checked_at DESC, id DESC);

-- A check is history: its facts never change. The one write it takes is the override (who, when, why), once, with the usual version and touch.
CREATE OR REPLACE FUNCTION fraud_check_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['override_reason', 'overridden_by', 'overridden_at', 'lock_version', 'updated_at', 'updated_by'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['override_reason', 'overridden_by', 'overridden_at', 'lock_version', 'updated_at', 'updated_by']) THEN
    RAISE EXCEPTION 'fraud_check is history: only an override can be recorded on it';
  END IF;
  IF OLD.overridden_at IS NOT NULL AND (NEW.override_reason IS DISTINCT FROM OLD.override_reason
     OR NEW.overridden_by IS DISTINCT FROM OLD.overridden_by OR NEW.overridden_at IS DISTINCT FROM OLD.overridden_at) THEN
    RAISE EXCEPTION 'a fraud check is overridden once';
  END IF;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'negative_list_touch' AND NOT tgisinternal) THEN
    CREATE TRIGGER negative_list_touch BEFORE UPDATE ON negative_list FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'negative_list_no_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER negative_list_no_delete BEFORE DELETE ON negative_list FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fraud_check_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER fraud_check_guard BEFORE UPDATE ON fraud_check FOR EACH ROW EXECUTE FUNCTION fraud_check_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fraud_check_touch' AND NOT tgisinternal) THEN
    CREATE TRIGGER fraud_check_touch BEFORE UPDATE ON fraud_check FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fraud_check_no_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER fraud_check_no_delete BEFORE DELETE ON fraud_check FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
  END IF;
END $$;

-- Row-level security (tenant_id = app_tenant()). enable_tenant_rls creates the policy, so skip a table that already has it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'negative_list' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.negative_list');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'fraud_check' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.fraud_check');
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON negative_list, fraud_check TO dsa_app;

-- 3. The look-back needs these two indexes (other lanes' tables; an index changes no row and no rule) -----------------------------------------------
CREATE INDEX IF NOT EXISTS loan_application_customer_created_idx ON loan_application (tenant_id, customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_address_live_pincode_idx ON customer_address (tenant_id, pincode) WHERE removed_at IS NULL;

-- 4. Permissions and role grants -------------------------------------------------------------------------------------------------------------
INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('fraud.read', 'See the fraud and risk check of an application and the negative list', 'M-136'),
  ('fraud.override', 'Override a HIGH fraud result with a reason, and keep the negative list', 'M-136')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-LOAN-OPS',   'fraud.read'),
    ('ROLE-COMPLIANCE', 'fraud.read'),
    ('ROLE-ORG-OWNER',  'fraud.read'),
    ('ROLE-ORG-OWNER',  'fraud.override'),
    ('ROLE-COMPLIANCE', 'fraud.override')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
ON CONFLICT DO NOTHING;
