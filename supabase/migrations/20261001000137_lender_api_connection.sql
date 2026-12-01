-- Migration 0137 (owner: Prathamesh, task P4-11 of the multi-lender plan): the lender API connection. Not applied to hosted.
-- Why: a lender that offers a partner API gets the case pushed to it on submit and tells us the status back (a signed webhook, with polling as the
-- fallback), instead of a person re-typing a spreadsheet. Each lender has its own endpoint, its own credentials and its own words for a status, so the
-- connection belongs to one lender (not to the tenant), and its status map says which of OUR case statuses each of the lender's words means.
--
-- What it does (additive; nothing is read, changed or removed):
--   1. lender_api_connection: one row per lender and environment: the provider, a vault reference for its credentials (never a secret), a small
--      non-secret config (the endpoint, a timeout, the polling interval), the status map, the public path its webhook calls, whether it is active
--      and when it last synced. Tenant row-level security; a connection is switched off, never deleted. Switching it on needs a status map.
--   2. resolve_lender_api_entry(path): the one way an unauthenticated lender call is tied to a tenant (SECURITY DEFINER, like resolve_public_entry).
--      It returns only an ACTIVE connection's tenant, id, lender, provider and environment; the signing secret stays in the vault.
--
-- Idempotent: a second run changes nothing. Apply it BEFORE the application code of P4-11 is deployed.

SET search_path = app, extensions, public;

-- 1. The status map: the lender's own words (keys) to the case statuses a lender may report (values). Kept as a function so the same rule holds for
-- every row, and so a verify script can see it. The keys are plain words (the same S3 patterns as migration 0134 refuse an identity or account number).
CREATE OR REPLACE FUNCTION lender_api_status_map_ok(m jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(m) = 'object'
     AND (SELECT count(*) FROM jsonb_object_keys(m)) <= 100
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_each(m) e
        WHERE jsonb_typeof(e.value) <> 'string'
           OR (e.value #>> '{}') NOT IN ('SUBMITTED', 'UNDER_PROCESSING', 'QUERY_RAISED', 'QUERY_RESPONDED', 'SANCTIONED', 'REJECTED', 'WITHDRAWN',
                                         'SANCTION_EXPIRED', 'SANCTION_CANCELLED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED')
           OR char_length(e.key) NOT BETWEEN 1 AND 60
           OR e.key !~ '^[A-Za-z0-9 _.-]+$'
           -- Plain words, so nothing shaped like an identity or account number: no 9-digit run, no Aadhaar-shaped or PAN-shaped key.
           OR e.key ~ '[0-9]{9,}'
           OR e.key ~ '[0-9]{4}[ -]?[0-9]{4}[ -]?[0-9]{4}'
           OR e.key ~ '[A-Z]{5}[0-9]{4}[A-Z]');
$$;

CREATE TABLE IF NOT EXISTS lender_api_connection (
  id               text PRIMARY KEY CHECK (id ~ '^lac_[A-Za-z0-9_-]+$'),
  tenant_id        text NOT NULL REFERENCES tenant(id),
  lender_id        text NOT NULL,
  capability       text NOT NULL DEFAULT 'LENDER.CASE_STATUS' CHECK (capability = 'LENDER.CASE_STATUS'),
  provider         text NOT NULL CHECK (provider ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  environment      text NOT NULL CHECK (environment IN ('SANDBOX', 'PRODUCTION')),
  -- A reference into the vault, never the credential itself, in the form every integration connection uses.
  credentials_ref  text NOT NULL CHECK (credentials_ref ~ '^vault://tenants/[A-Za-z0-9_-]+/(sandbox|production)/[A-Za-z0-9_-]+/credentials$'),
  -- The endpoint, a timeout, the polling interval: nothing secret. The pattern refuses the names a secret would go under.
  config           jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object' AND config::text !~* '(password|secret|apikey|token|bearer|privatekey)'),
  status_map       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (lender_api_status_map_ok(status_map)),
  -- The public path the lender's webhook calls. Random, so it cannot be guessed; the call is also signed.
  webhook_path_id  text NOT NULL CHECK (webhook_path_id ~ '^lw_[A-Za-z0-9_-]{24,64}$'),
  active           boolean NOT NULL DEFAULT false,
  last_sync_at     timestamptz,
  last_sync_outcome text CHECK (last_sync_outcome IS NULL OR last_sync_outcome IN ('PUSHED', 'UPDATED', 'NO_CHANGE', 'FAILED', 'TEST_OK', 'TEST_FAILED')),
  lock_version     integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       text NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, lender_id, environment),
  UNIQUE (webhook_path_id),
  FOREIGN KEY (tenant_id, lender_id) REFERENCES lender (tenant_id, id),
  -- A connection that cannot say what the lender's words mean cannot be switched on.
  CONSTRAINT lender_api_connection_active_has_map CHECK (NOT active OR status_map <> '{}'::jsonb),
  -- One tenant's credentials are never used for another: the reference must be this tenant's own, in this connection's own environment.
  CONSTRAINT lender_api_connection_credentials_own_tenant CHECK (starts_with(credentials_ref, 'vault://tenants/' || tenant_id || '/' || lower(environment) || '/'))
);
CREATE INDEX IF NOT EXISTS lender_api_connection_active_idx ON lender_api_connection (tenant_id, lender_id) WHERE active;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lender_api_connection_touch' AND NOT tgisinternal) THEN
    CREATE TRIGGER lender_api_connection_touch BEFORE UPDATE ON lender_api_connection FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lender_api_connection_no_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER lender_api_connection_no_delete BEFORE DELETE ON lender_api_connection FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
  END IF;
END $$;

-- Row-level security (tenant_id = app_tenant()). enable_tenant_rls creates the policy, so skip a table that already has it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lender_api_connection' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.lender_api_connection');
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON lender_api_connection TO dsa_app;

-- 2. The public entry of a lender's webhook ----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION resolve_lender_api_entry(p_webhook_path_id text)
RETURNS TABLE (tenant_id text, connection_id text, lender_id text, provider text, environment text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = app, pg_temp
AS $$
  SELECT c.tenant_id, c.id, c.lender_id, c.provider, c.environment
  FROM app.lender_api_connection c
  WHERE c.webhook_path_id = p_webhook_path_id
    AND c.active
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION resolve_lender_api_entry(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_lender_api_entry(text) TO dsa_app;
