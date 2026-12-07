-- Migration 0174 (owner: Vaibhav; applications lane with Dipanshu's review, sanctions lane with Devyani's review; number taken
-- 2026-12-07, the next free after 0173 connector_compliance). Step 4 of the RBI readiness plan.
--
-- RBI NBFC Responsible Business Conduct (Second Amendment) Directions 2026, DSA rules in force from 1 January 2027:
--   101N  a DSA discloses the fees and interest upfront. fee_disclosure records each time a customer was shown a lender's rate range,
--         processing fee and EMI range for their file: what was shown (a snapshot, so a later policy change does not rewrite it), how
--         (channel), when, and the evidence. The API copies the figures from the latest lender match for that lender, or takes them
--         from the request when there is no match. A file is not submitted to a lender without a disclosure for that lender.
--   KFS   the lender issues the Key Facts Statement; kfs_receipt records that the customer received it (day, channel, the lender's KFS
--         reference and the evidence), which protects the DSA. It is shown as missing on the sanction until recorded; it blocks nothing.
-- Both tables are append-only (a correction is recorded again; the newest is in force), RLS on the tenant, dsa_app SELECT and INSERT.
-- Permissions: the API uses existing codes (lender_match.run or lender_case.submit to record a disclosure, sanction.record for a KFS
-- receipt; reads follow the application's scope and sanction.read), so no grant or role change. Additive, idempotent.
-- Verify: tools/sql/0174/verify.sql. Rollback: tools/sql/0174/rollback.sql (refuses while any record exists).

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS fee_disclosure (
  id                     text PRIMARY KEY,
  tenant_id              text NOT NULL REFERENCES tenant(id),
  application_id         text NOT NULL,
  lender_id              text NOT NULL,
  policy_id              text,
  match_run_id           text,
  rate_min_bps           integer NOT NULL CHECK (rate_min_bps BETWEEN 0 AND 10000),
  rate_max_bps           integer NOT NULL CHECK (rate_max_bps BETWEEN 0 AND 10000),
  processing_fee_bps     integer CHECK (processing_fee_bps IS NULL OR processing_fee_bps BETWEEN 0 AND 10000),
  processing_fee_amount  numeric(18,2) CHECK (processing_fee_amount IS NULL OR processing_fee_amount >= 0),
  emi_min                numeric(18,2) CHECK (emi_min IS NULL OR emi_min >= 0),
  emi_max                numeric(18,2) CHECK (emi_max IS NULL OR emi_max >= 0),
  other_charges          text CHECK (other_charges IS NULL OR char_length(other_charges) BETWEEN 1 AND 500),
  currency               char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  channel                text NOT NULL CHECK (channel IN ('IN_PERSON', 'PHONE', 'VIDEO_CALL', 'EMAIL', 'WHATSAPP', 'SMS')),
  disclosed_at           timestamptz NOT NULL,
  evidence_ref           text NOT NULL CHECK (char_length(evidence_ref) BETWEEN 3 AND 512),
  recorded_by            text NOT NULL,
  recorded_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id),
  FOREIGN KEY (tenant_id, lender_id)      REFERENCES lender (tenant_id, id),
  FOREIGN KEY (tenant_id, policy_id)      REFERENCES lender_policy (tenant_id, id),
  FOREIGN KEY (tenant_id, match_run_id)   REFERENCES lender_match_run (tenant_id, id),
  CHECK (rate_max_bps >= rate_min_bps),
  CHECK (emi_min IS NULL OR emi_max IS NULL OR emi_max >= emi_min),
  -- The figures come from a match run's policy, or were typed in: a policy is named exactly when a run is.
  CHECK ((policy_id IS NULL) = (match_run_id IS NULL))
);

CREATE INDEX IF NOT EXISTS fee_disclosure_app_lender_idx
  ON fee_disclosure (tenant_id, application_id, lender_id, disclosed_at DESC, id DESC);

DROP TRIGGER IF EXISTS fee_disclosure_append_only ON fee_disclosure;
CREATE TRIGGER fee_disclosure_append_only
  BEFORE UPDATE OR DELETE ON fee_disclosure
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE IF NOT EXISTS kfs_receipt (
  id             text PRIMARY KEY,
  tenant_id      text NOT NULL REFERENCES tenant(id),
  sanction_id    text NOT NULL,
  received_on    date NOT NULL,
  channel        text NOT NULL CHECK (channel IN ('IN_PERSON', 'EMAIL', 'WHATSAPP', 'SMS', 'LENDER_PORTAL', 'COURIER')),
  kfs_reference  text CHECK (kfs_reference IS NULL OR char_length(kfs_reference) BETWEEN 2 AND 120),
  evidence_ref   text NOT NULL CHECK (char_length(evidence_ref) BETWEEN 3 AND 512),
  recorded_by    text NOT NULL,
  recorded_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sanction_id) REFERENCES sanction (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS kfs_receipt_sanction_idx
  ON kfs_receipt (tenant_id, sanction_id, recorded_at DESC, id DESC);

DROP TRIGGER IF EXISTS kfs_receipt_append_only ON kfs_receipt;
CREATE TRIGGER kfs_receipt_append_only
  BEFORE UPDATE OR DELETE ON kfs_receipt
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'fee_disclosure' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.fee_disclosure');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'kfs_receipt' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.kfs_receipt');
  END IF;
END $$;

GRANT SELECT, INSERT ON fee_disclosure TO dsa_app;   -- history is never rewritten
GRANT SELECT, INSERT ON kfs_receipt TO dsa_app;
