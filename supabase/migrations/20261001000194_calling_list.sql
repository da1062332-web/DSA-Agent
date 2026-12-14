-- Migration: 20261001000194_calling_list.sql
-- Owner: Bhushan (crm/leads). Calling lists, asked for by the project owner on 2026-12-14. 0193 is taken by the renumbered compliance
--   evidence export on another working copy, so this is 0194.
-- Why: the Owner has names and mobile numbers for telecallers to call. A CSV "Leads" import makes a lead of every row, before anyone has
--   spoken to the person. A calling list holds the rows instead; a lead is created only when a telecaller records "interested".
--
--   calling_list        one per upload: its name, file name and how many rows were added or left out, and why.
--   calling_list_entry  one per number: who it is given to, the last outcome, the callback time and, once interested, the lead.
--                       status PENDING or CALLBACK is open; INTERESTED, NOT_INTERESTED, WRONG_NUMBER and DO_NOT_CALL are closed.
--                       A number is open at most once in a tenant. A DO_NOT_CALL number is left out of later uploads.
--
-- Permissions: calling_list.manage (Owner: upload, share out, see every list) and calling_list.work (Telecaller: own entries only).
-- The Small DSA starter (M-189, M-190) is replaced so new tenants' Telecallers hold calling_list.work. RLS on the tenant; dsa_app
-- SELECT, INSERT, UPDATE, no DELETE. Additive and idempotent. Verify: tools/sql/0194/verify.sql. Rollback: tools/sql/0194/rollback.sql.

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS calling_list (
  id                   text PRIMARY KEY CHECK (id ~ '^cls_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id            text NOT NULL REFERENCES tenant(id),
  name                 text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  file_name            text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
  total_rows           integer NOT NULL CHECK (total_rows >= 0),
  added_count          integer NOT NULL CHECK (added_count >= 0),
  skipped_invalid      integer NOT NULL DEFAULT 0 CHECK (skipped_invalid >= 0),
  skipped_duplicate    integer NOT NULL DEFAULT 0 CHECK (skipped_duplicate >= 0),
  skipped_listed       integer NOT NULL DEFAULT 0 CHECK (skipped_listed >= 0),
  skipped_do_not_call  integer NOT NULL DEFAULT 0 CHECK (skipped_do_not_call >= 0),
  lock_version         integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS calling_list_recent_idx ON calling_list (tenant_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS calling_list_entry (
  id                text PRIMARY KEY CHECK (id ~ '^cle_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id         text NOT NULL REFERENCES tenant(id),
  list_id           text NOT NULL,
  row_number        integer NOT NULL CHECK (row_number >= 1),
  full_name         text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 200),
  mobile_e164       text NOT NULL CHECK (mobile_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  mobile_hash       bytea NOT NULL,
  status            text NOT NULL DEFAULT 'PENDING'
                      CHECK (status IN ('PENDING','CALLBACK','INTERESTED','NOT_INTERESTED','WRONG_NUMBER','DO_NOT_CALL')),
  assigned_user_id  text,
  assigned_at       timestamptz,
  callback_at       timestamptz,
  note              text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  attempts          integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_outcome_at   timestamptz,
  lead_id           text,
  lock_version      integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES calling_list (tenant_id, id),
  FOREIGN KEY (tenant_id, assigned_user_id) REFERENCES app_user (tenant_id, id),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES lead (tenant_id, id),
  CONSTRAINT calling_list_entry_lead_check CHECK ((status = 'INTERESTED') = (lead_id IS NOT NULL)),
  CONSTRAINT calling_list_entry_callback_check CHECK ((status = 'CALLBACK') = (callback_at IS NOT NULL))
);
-- One open entry per number, so two telecallers are never given the same person (also under two uploads at once).
CREATE UNIQUE INDEX IF NOT EXISTS calling_list_entry_open_number_uq ON calling_list_entry (tenant_id, mobile_hash)
  WHERE status IN ('PENDING','CALLBACK');
CREATE INDEX IF NOT EXISTS calling_list_entry_number_idx ON calling_list_entry (tenant_id, mobile_hash);
CREATE INDEX IF NOT EXISTS calling_list_entry_mine_idx ON calling_list_entry (tenant_id, assigned_user_id, status);
CREATE INDEX IF NOT EXISTS calling_list_entry_list_idx ON calling_list_entry (tenant_id, list_id, row_number, id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'calling_list' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.calling_list');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'calling_list_entry' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.calling_list_entry');
  END IF;
END $$;
DROP TRIGGER IF EXISTS calling_list_touch ON calling_list;
CREATE TRIGGER calling_list_touch BEFORE UPDATE ON calling_list FOR EACH ROW EXECUTE FUNCTION touch_row();
DROP TRIGGER IF EXISTS calling_list_entry_touch ON calling_list_entry;
CREATE TRIGGER calling_list_entry_touch BEFORE UPDATE ON calling_list_entry FOR EACH ROW EXECUTE FUNCTION touch_row();

-- No DELETE: an entry is closed by its outcome and stays, so a "do not call" number is remembered.
GRANT SELECT, INSERT, UPDATE ON calling_list, calling_list_entry TO dsa_app;

-- ---- permissions ----------------------------------------------------------------------------------------------------------------------

INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('calling_list.manage', 'Upload a calling list, share its entries out to telecallers and see every list', 'M-194'),
  ('calling_list.work', 'Work the calling-list entries given to you: see the number and record the call outcome', 'M-194')
ON CONFLICT DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, w.permission_code
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN (VALUES
    ('ROLE-ORG-OWNER', 'calling_list.manage'),
    ('ROLE-SALES-EXEC', 'calling_list.work')
  ) AS w(role_code, permission_code) ON w.role_code = r.code
ON CONFLICT DO NOTHING;

-- ---- Small DSA starter roles (new tenants) --------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.platform_apply_role_preset(p_tenant_id text, p_preset text, p_actor text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  v_made integer := 0;
  r record;
  v_role_id text;
BEGIN
  PERFORM platform_require_realm();
  IF p_preset NOT IN ('OWNER_ONLY', 'SMALL_DSA') THEN
    RAISE EXCEPTION 'Unknown role preset.' USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenant WHERE id = p_tenant_id AND tenant_type <> 'PLATFORM') THEN
    RAISE EXCEPTION 'Tenant not found.' USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
  END IF;
  -- The Owner is paid no staff incentive (M-187) and shares calling lists out without working them (M-194). The provisioning function
  -- gives the Owner every tenant permission in the catalogue; take these two back for both presets.
  DELETE FROM role_permission rp USING role ro
   WHERE rp.role_id = ro.id AND ro.tenant_id = p_tenant_id AND ro.code = 'ROLE-ORG-OWNER'
     AND rp.permission_code IN ('incentive.own', 'calling_list.work');
  IF p_preset = 'OWNER_ONLY' THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
    ('ROLE-RM', 'Relationship manager', ARRAY[
      'activity.create', 'activity.read', 'application.cancel', 'application.create',
      'application.read', 'application.reopen', 'application.update', 'application.withdraw',
      'bank_analysis.read', 'call_recording.read', 'complaint.create', 'complaint.read',
      'connector.read', 'consent.record', 'credit_report.read', 'customer.create',
      'customer.read', 'customer.update', 'document.download', 'document.upload',
      'document.view', 'eligibility.read', 'incentive.own', 'lead.archive',
      'lead.assign', 'lead.create', 'lead.merge', 'lead.qualify',
      'lead.read', 'lead.reopen', 'lead.update', 'lender_match.run',
      'lender_policy.read', 'message.send', 'share.create', 'support_ticket.create',
      'task.assign', 'task.create', 'task.read', 'task.update',
      'telephony.call'
    ]::text[]),
    ('ROLE-SALES-EXEC', 'Telecaller', ARRAY[
      'activity.create', 'activity.read', 'activity.update', 'calling_list.work', 'complaint.create',
      'complaint.read', 'consent.record', 'incentive.own', 'lead.create',
      'lead.read', 'lead.update', 'message.send', 'support_ticket.create',
      'task.read', 'task.update', 'telephony.call'
    ]::text[]),
    ('ROLE-LOAN-OPS', 'Loan operations', ARRAY[
      'application.assign', 'application.close', 'application.read', 'application.reopen',
      'application.review', 'application.update', 'application.withdraw', 'bank_analysis.read',
      'bank_analysis.run', 'complaint.manage', 'consent.record', 'credit_report.pull',
      'credit_report.read', 'customer.read', 'customer.reveal_sensitive', 'customer.update',
      'disbursement.read', 'disbursement.record', 'disbursement.verify', 'document.download',
      'document.review', 'document.upload', 'document.view', 'document.waive',
      'fraud.read', 'incentive.own', 'lender_case.read', 'lender_case.submit',
      'lender_case.update_status', 'lender_match.run', 'lender_policy.read', 'lender.read',
      'message.send', 'sanction.read', 'sanction.record', 'support_ticket.create',
      'task.read', 'task.update', 'verification.complete', 'verification.create',
      'verification.perform', 'verification.read', 'verification.update'
    ]::text[]),
    ('ROLE-FINANCE-EXEC', 'Finance executive', ARRAY[
      'adjustment.create', 'commission.calculate', 'commission.plan.edit', 'commission.view',
      'connector.bank_change_approve', 'connector.read', 'disbursement.read', 'disbursement.verify',
      'export.run', 'finance.dispute', 'finance.period_close', 'finance.reconcile',
      'finance.view', 'incentive.manage', 'incentive.own', 'incentive.read',
      'invoice.manage', 'invoice.view', 'ledger.view', 'payout.disburse',
      'payout.record_payment', 'payout.request', 'payout.view', 'reconciliation.view',
      'support_ticket.create'
    ]::text[])
    ) AS t(code, name, perms)
  LOOP
    IF EXISTS (SELECT 1 FROM role WHERE tenant_id = p_tenant_id AND code = r.code) THEN
      CONTINUE;
    END IF;
    v_role_id := 'role_' || new_ulid();
    INSERT INTO role (id, tenant_id, code, name, is_template, version, created_by)
    VALUES (v_role_id, p_tenant_id, r.code, r.name, false, 1, p_actor);
    INSERT INTO role_permission (tenant_id, role_id, permission_code)
    SELECT p_tenant_id, v_role_id, pm.code
      FROM permission pm
     WHERE pm.code = ANY (r.perms) AND pm.code NOT LIKE 'platform.%';
    v_made := v_made + 1;
  END LOOP;
  RETURN v_made;
END $$;

REVOKE ALL ON FUNCTION app.platform_apply_role_preset(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_apply_role_preset(text, text, text) TO dsa_app;
