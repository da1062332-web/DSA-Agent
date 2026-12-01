-- Migration 0106 (owner: Vaibhav, task P4-15 bank-statement analysis, checklist 7.2): the analysis of bank statements already uploaded to
-- an application. Statements stay where they are (document + document_version, BANK_STATEMENT, S3); this table holds one analysis run
-- and the summary a vendor returns. Three changes, all additive:
--
--   1. bank_statement_analysis  one row per run: the exact document versions analysed, the consent it relied on, the vendor and its
--                               reference, the status, and the summary (period, average balance, average salary, EMI debits, bounce
--                               count, cash deposit share, the account's last four digits). Money is whole paise (bigint, never a
--                               float), as in application_collateral. No column holds a full account number, and none may be added:
--                               account_last4 accepts exactly four digits. The vendor's raw payload is not kept here (it stays in
--                               inbound_webhook, masked by the integrations module).
--   2. consent_record.purpose   gains BANK_STATEMENT_ANALYSIS. The existing check is found by its definition and re-created with the five
--                               existing values plus this one, so no current consent changes meaning.
--   3. bank_analysis.run / .read  run for Loan operations and the DSA owner, read for the RM (not on the platform tenant).
--
-- Retention: not decided. The retention period for statements, analyses and vendor reports is pending the owner's approval (P4-15 P1),
-- so this migration sets no retention class, expiry or purge rule. Removal is not possible here either: dsa_app has no DELETE grant.
-- tenant_id, row level security (app_tenant()) and lock_version for If-Match, as on every tenant table. The id is a prefixed ULID (bsa_…).
-- Idempotent: every step checks before it changes. Not applied to hosted.

SET search_path = app, extensions, public;

-- 1. The analysis table ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bank_statement_analysis (            -- P4-15
  id                      text PRIMARY KEY,
  tenant_id               text NOT NULL REFERENCES tenant(id),
  application_id          text NOT NULL,
  document_version_ids    text[] NOT NULL CHECK (cardinality(document_version_ids) BETWEEN 1 AND 24),
  consent_record_id       text NOT NULL REFERENCES consent_record(id),
  vendor                  text NOT NULL CHECK (vendor ~ '^[A-Z0-9_]{2,40}$'),
  vendor_reference        text CHECK (vendor_reference IS NULL OR char_length(vendor_reference) BETWEEN 1 AND 200),
  status                  text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','SUBMITTED','COMPLETED','FAILED')),
  period_from             date,
  period_to               date,
  avg_balance_paise       bigint,
  avg_salary_paise        bigint CHECK (avg_salary_paise IS NULL OR avg_salary_paise >= 0),
  emi_debits_paise        bigint CHECK (emi_debits_paise IS NULL OR emi_debits_paise >= 0),
  bounce_count            integer CHECK (bounce_count IS NULL OR bounce_count >= 0),
  cash_deposit_share      numeric(5,2) CHECK (cash_deposit_share IS NULL OR cash_deposit_share BETWEEN 0 AND 100),
  account_last4           text CHECK (account_last4 IS NULL OR account_last4 ~ '^[0-9]{4}$'),
  report_document_id      text,
  failure_code            text CHECK (failure_code IS NULL OR failure_code ~ '^[A-Z0-9_]{2,60}$'),
  submitted_at            timestamptz,
  completed_at            timestamptz,
  lock_version            integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id),
  CONSTRAINT bank_statement_analysis_period_check CHECK (period_from IS NULL OR period_to IS NULL OR period_from <= period_to),
  -- A summary exists only on a completed run, and a completed run always has its completion time; a failed run always says why.
  CONSTRAINT bank_statement_analysis_completed_check CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL)),
  CONSTRAINT bank_statement_analysis_failed_check CHECK ((status = 'FAILED') = (failure_code IS NOT NULL)),
  CONSTRAINT bank_statement_analysis_summary_check CHECK (
    status = 'COMPLETED' OR (avg_balance_paise IS NULL AND avg_salary_paise IS NULL AND emi_debits_paise IS NULL
                             AND bounce_count IS NULL AND cash_deposit_share IS NULL AND account_last4 IS NULL)
  )
);

-- One vendor reference names one run, so a repeated webhook finds the same row.
CREATE UNIQUE INDEX IF NOT EXISTS bank_statement_analysis_vendor_ref_uq
  ON bank_statement_analysis (tenant_id, vendor, vendor_reference) WHERE vendor_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS bank_statement_analysis_app_idx
  ON bank_statement_analysis (tenant_id, application_id, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'bank_statement_analysis'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('bank_statement_analysis');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'bank_statement_analysis_touch') THEN
    CREATE TRIGGER bank_statement_analysis_touch BEFORE UPDATE ON bank_statement_analysis FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON bank_statement_analysis TO dsa_app;

-- 2. Consent purpose ------------------------------------------------------------------------------------------------------------------
-- The purpose list was declared inline in 0003, so its name is the server's choice. It is found by its definition (the check that lists
-- MARKETING; the other purpose check, on purpose_target, does not) and re-created under a fixed name with one value added.
DO $$
DECLARE v_name text;
BEGIN
  SELECT c.conname INTO v_name
    FROM pg_constraint c
   WHERE c.conrelid = 'app.consent_record'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%MARKETING%';
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Migration 0106: the consent_record purpose check was not found';
  END IF;
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conrelid = 'app.consent_record'::regclass AND conname = v_name))
       NOT LIKE '%BANK_STATEMENT_ANALYSIS%' THEN
    EXECUTE format('ALTER TABLE app.consent_record DROP CONSTRAINT %I', v_name);
    ALTER TABLE app.consent_record ADD CONSTRAINT consent_record_purpose_check CHECK (purpose IN (
      'CONTACT', 'LOAN_PROCESSING', 'SHARE_WITH_LENDER', 'VERIFICATION_CHECK', 'MARKETING', 'BANK_STATEMENT_ANALYSIS'));
  END IF;
END $$;

-- 3. Permissions and role grants ------------------------------------------------------------------------------------------------------
INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('bank_analysis.run', 'Start a bank-statement analysis on an application''s uploaded statements (needs the customer''s consent)', 'M-106'),
  ('bank_analysis.read', 'View the bank-statement analysis summary of an application', 'M-106')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, g.permission_code
  FROM (VALUES
    ('ROLE-LOAN-OPS',  'bank_analysis.run'),
    ('ROLE-ORG-OWNER', 'bank_analysis.run'),
    ('ROLE-RM',        'bank_analysis.read')
  ) AS g(role_code, permission_code)
  JOIN app.role r ON r.code = g.role_code
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
ON CONFLICT DO NOTHING;
