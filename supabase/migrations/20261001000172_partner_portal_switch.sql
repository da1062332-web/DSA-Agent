-- Migration 0172: partner portal switch, partner invites and partner sign-ups (task F-09). Owner: Bhushan (number taken 2026-12-08, the next
-- after 0171; the 0155 the task page names is already used).
-- Why: the partner (connector) portal exists on /portal/v1, but only the platform operator could switch it (the MOD-CPT entitlement). A DSA
-- owner may want partners to self-serve, or to keep them off the system and send a monthly statement. This adds the owner's own switch, one
-- switch per section, and the self-onboarding a portal needs (an invite link, a public sign-up, an owner approval).
--
-- partner_portal_setting: one row per tenant. A tenant with no row has the portal OFF, so a new tenant starts closed. The backfill below gives
--   every existing tenant a row with the portal ON and today's sections on (self sign-up did not exist, so it starts off): nothing changes
--   for a DSA until its owner decides. The platform entitlement MOD-CPT still wins and is checked by the portal gate, not stored here.
-- partner_invite: a single-use, expiring link a staff member sends to a partner. Only the sha256 of the token is stored, and
--   resolve_partner_invite() finds the tenant for the unauthenticated sign-up page (the pattern of resolve_public_apply_link, migration 0074).
-- partner_signup: what the partner typed. The PAN is encrypted and blind-indexed as for a connector, the bank account is kept only as a
--   masked form plus the IFSC (no account number is stored), and nothing here is a login: approval creates the connector.
--
-- New tables only: RLS, FORCE RLS, tenant policies and GRANTs to dsa_app are here. Two permissions, granted to the DSA owner role.
-- Re-runnable: every statement is guarded.

SET search_path = app, extensions, public;

-- ---- the owner's switch ---------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS partner_portal_setting (
  tenant_id     text PRIMARY KEY REFERENCES tenant(id),
  enabled       boolean NOT NULL DEFAULT false,
  -- The sections the owner allows: submitLeads, trackCases, earnings, rateCard, disputes, payoutRequests, documentUpload, selfSignUp.
  -- A missing key is off. Only booleans are allowed (checked below), so a typo cannot read as on.
  sections      jsonb NOT NULL DEFAULT '{}'::jsonb,
  lock_version  integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text NOT NULL DEFAULT 'SYSTEM',
  CONSTRAINT partner_portal_setting_sections_check CHECK (
    jsonb_typeof(sections) = 'object'
    AND NOT jsonb_path_exists(sections, '$.* ? (@.type() != "boolean")')
  )
);

-- ---- invites --------------------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS partner_invite (
  id                        text PRIMARY KEY CHECK (id ~ '^pin_[A-Za-z0-9_-]+$'),
  tenant_id                 text NOT NULL REFERENCES tenant(id),
  token_hash                text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  -- The branch the partner will belong to and the staff member who will own the relationship: both come from whoever sends the invite.
  branch_id                 text NOT NULL,
  relationship_owner_user_id text NOT NULL,
  -- A label for the sender's own list ("CA Mehta"); it is not shown to the partner and never holds an identifier.
  invitee_hint              text CHECK (invitee_hint IS NULL OR char_length(invitee_hint) BETWEEN 2 AND 100),
  expires_at                timestamptz NOT NULL,
  used_at                   timestamptz,
  lock_version              integer NOT NULL DEFAULT 0,
  created_at                timestamptz NOT NULL DEFAULT now(),
  created_by                text NOT NULL,
  updated_at                timestamptz NOT NULL DEFAULT now(),
  updated_by                text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branch (tenant_id, id),
  FOREIGN KEY (tenant_id, relationship_owner_user_id) REFERENCES app_user (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS partner_invite_tenant_idx ON partner_invite (tenant_id, created_at DESC);

-- ---- sign-ups -------------------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS partner_signup (
  id                     text PRIMARY KEY CHECK (id ~ '^psu_[A-Za-z0-9_-]+$'),
  tenant_id              text NOT NULL REFERENCES tenant(id),
  invite_id              text NOT NULL,
  connector_type         text NOT NULL,
  legal_name             text NOT NULL CHECK (char_length(legal_name) BETWEEN 3 AND 255),
  contact_person         text NOT NULL CHECK (char_length(contact_person) BETWEEN 2 AND 100),
  mobile_e164            text NOT NULL CHECK (mobile_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  mobile_hash            bytea NOT NULL,
  email                  text NOT NULL,
  email_hash             bytea NOT NULL,
  pan_ciphertext         bytea NOT NULL,
  pan_hash               bytea NOT NULL,
  pan_masked             text NOT NULL CHECK (pan_masked ~ '^[A-Z]{5}\*{4}[A-Z]$'),
  gstin                  text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  address_line           text NOT NULL CHECK (char_length(address_line) BETWEEN 5 AND 300),
  pincode                text NOT NULL CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  -- The bank account as the partner gave it, kept only as the last four digits, and the IFSC. Staff add and check the real account after
  -- approval, through the connector's bank account flow (which holds it encrypted).
  account_masked         text NOT NULL CHECK (account_masked ~ '^X+[0-9]{4}$'),
  ifsc                   text NOT NULL CHECK (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  -- The version of the code of conduct and partner agreement the partner accepted, and when.
  agreement_version      text NOT NULL CHECK (agreement_version ~ '^[A-Za-z0-9._-]{2,40}$'),
  agreement_accepted_at  timestamptz NOT NULL,
  status                 text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decision_reason        text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 500),
  decided_by             text,
  decided_at             timestamptz,
  connector_id           text,
  lock_version           integer NOT NULL DEFAULT 0,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  updated_by             text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, invite_id) REFERENCES partner_invite (tenant_id, id),
  -- An invite is used once, so one sign-up per invite.
  CONSTRAINT partner_signup_invite_uq UNIQUE (tenant_id, invite_id),
  -- A decision names who made it and when; a rejection says why; an approval names the connector it created.
  CONSTRAINT partner_signup_decision_check CHECK (
    (status = 'PENDING' AND decided_by IS NULL AND decided_at IS NULL AND connector_id IS NULL)
    OR (status = 'APPROVED' AND decided_by IS NOT NULL AND decided_at IS NOT NULL AND connector_id IS NOT NULL)
    OR (status = 'REJECTED' AND decided_by IS NOT NULL AND decided_at IS NOT NULL AND decision_reason IS NOT NULL AND connector_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS partner_signup_queue_idx ON partner_signup (tenant_id, status, created_at DESC);

-- ---- RLS, grants ----------------------------------------------------------------------------------------------------------------------

ALTER TABLE partner_portal_setting ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_portal_setting FORCE ROW LEVEL SECURITY;
ALTER TABLE partner_invite ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_invite FORCE ROW LEVEL SECURITY;
ALTER TABLE partner_signup ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_signup FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['partner_portal_setting', 'partner_invite', 'partner_signup'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = t AND policyname = t || '_tenant_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON app.%I FOR ALL USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())',
        t || '_tenant_isolation', t
      );
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON partner_portal_setting TO dsa_app;
GRANT SELECT, INSERT, UPDATE ON partner_invite TO dsa_app;
GRANT SELECT, INSERT, UPDATE ON partner_signup TO dsa_app;

-- ---- the public sign-up page finds its tenant -------------------------------------------------------------------------------------------

-- The unauthenticated sign-up page knows only its token. This returns the invite's tenant and the facts the sign-up needs for a valid,
-- unexpired, unused invite, so the API can open a tenant transaction; it never returns another invite's data.
CREATE OR REPLACE FUNCTION resolve_partner_invite(p_token_hash text)
RETURNS TABLE (
  tenant_id text,
  invite_id text,
  branch_id text,
  relationship_owner_user_id text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = app, pg_temp
AS $$
  SELECT tenant_id, id, branch_id, relationship_owner_user_id
    FROM app.partner_invite
   WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION resolve_partner_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_partner_invite(text) TO dsa_app;

-- ---- permissions ----------------------------------------------------------------------------------------------------------------------

INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('partner_portal.manage', 'Switch the partner portal and each of its sections on or off for the tenant', 'M-172'),
  ('partner_signup.approve', 'Approve or reject a partner who signed up from an invite link', 'M-172')
ON CONFLICT DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, w.permission_code
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN (VALUES
    ('ROLE-ORG-OWNER', 'partner_portal.manage'),
    ('ROLE-ORG-OWNER', 'partner_signup.approve')
  ) AS w(role_code, permission_code) ON w.role_code = r.code
ON CONFLICT DO NOTHING;

-- ---- existing tenants keep what they have -----------------------------------------------------------------------------------------------

-- Every tenant that exists now gets the portal ON with today's sections on, so nothing changes until its owner decides. Self sign-up did not
-- exist and starts off. A tenant created later has no row, which reads as OFF. Never overwrites a row that is already there.
INSERT INTO app.partner_portal_setting (tenant_id, enabled, sections, updated_by)
SELECT t.id, true,
       '{"submitLeads": true, "trackCases": true, "earnings": true, "rateCard": true, "disputes": true, "payoutRequests": true, "documentUpload": true, "selfSignUp": false}'::jsonb,
       'M-172'
  FROM app.tenant t
 WHERE t.tenant_type <> 'PLATFORM'
ON CONFLICT (tenant_id) DO NOTHING;
