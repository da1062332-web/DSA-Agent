-- Migration 0169 (owner: Bhushan; owner decision 2026-12-07, option A of docs/CONNECTOR_VERIFICATION_DECISION.md): a consent record can be
-- a connector's consent to its own KYC check.
--
-- Why: connector activation needs a VERIFIED verification whose subject is the connector (migration 0101), and every verification needs an
-- ACTIVE VERIFICATION_CHECK consent of the subject it is about. consent_record accepted only LEAD and CUSTOMER subjects, so no connector
-- verification could be recorded and no connector could be activated. The connector gives the consent with the onboarding agreement; staff
-- record it, and the KYC check then follows the same consent model as a customer's.
--
-- As in 0101: a CONNECTOR consent names its connector (connector_id, composite foreign key, so it cannot point at another tenant's
-- connector), its subject_id is that connector, and only a CONNECTOR consent may carry a connector. A connector consent is for verification
-- only. Existing records keep their subject and connector_id NULL, so nothing already recorded changes meaning. consent_record stays
-- withdraw-only (consent_record_guard) and undeletable (consent_record_no_delete): this migration adds a column and constraints only.
-- Idempotent: re-running it leaves the same definitions.

SET search_path = app, extensions, public;

ALTER TABLE consent_record ADD COLUMN IF NOT EXISTS connector_id text;

ALTER TABLE consent_record DROP CONSTRAINT IF EXISTS consent_record_subject_type_check;
ALTER TABLE consent_record ADD CONSTRAINT consent_record_subject_type_check
  CHECK (subject_type IN ('LEAD', 'CUSTOMER', 'CONNECTOR'));

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'consent_record_connector_fk' AND conrelid = 'app.consent_record'::regclass) THEN
    ALTER TABLE consent_record ADD CONSTRAINT consent_record_connector_fk
      FOREIGN KEY (tenant_id, connector_id) REFERENCES connector (tenant_id, id);
  END IF;
END $$;

ALTER TABLE consent_record DROP CONSTRAINT IF EXISTS consent_record_connector_subject_check;
ALTER TABLE consent_record ADD CONSTRAINT consent_record_connector_subject_check CHECK (
  (subject_type = 'CONNECTOR') = (connector_id IS NOT NULL)
  AND (subject_type <> 'CONNECTOR' OR subject_id = connector_id)
  AND (subject_type <> 'CONNECTOR' OR purpose = 'VERIFICATION_CHECK')
);

CREATE INDEX IF NOT EXISTS consent_record_connector_idx
  ON consent_record (tenant_id, connector_id, captured_at DESC)
  WHERE connector_id IS NOT NULL;
