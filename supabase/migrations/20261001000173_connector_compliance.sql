-- Migration 0173 (owner: Vaibhav, connectors lane with Bhushan's review; number taken 2026-12-07, the next free after 0172 partner_portal_switch on beta).
-- RBI NBFC Responsible Business Conduct (Second Amendment) Directions 2026, DSA rules in force from 1 January 2027:
--   101F  a signed undertaking (code of conduct) before a DSA is given sales work;
--   101D  the DSA's certification;
--   101B  training of the DSA's staff.
-- A connector's compliance records are kept here: one row per document recorded, append-only. A correction or a renewal is a new row,
-- and the newest row of each kind is the one in force, so the history of what was signed and when is never rewritten.
--   UNDERTAKING    document_version (the undertaking / code-of-conduct version signed) and signed_on.
--   CERTIFICATION  certification_type, issuer, certificate_number, issued_on and valid_to (valid_to after issued_on).
--   TRAINING       course_name and completed_on.
-- Every row points at its evidence (evidence_ref: the uploaded signed copy or certificate, a document id or file reference, never an
-- identity number). Activation of a connector needs an undertaking and an ACTIVE agreement in force (API, connector-service.ts).
-- Permissions: the API uses connector.manage to record and connector.read to read, so no grant or role change. Additive, idempotent.
-- Verify: tools/sql/0173/verify.sql. Rollback: tools/sql/0173/rollback.sql (refuses while any record exists).

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS connector_compliance_record (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL REFERENCES tenant(id),
  connector_id        text NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('UNDERTAKING', 'CERTIFICATION', 'TRAINING')),
  document_version    text CHECK (document_version ~ '^[A-Z0-9._-]{2,40}$'),
  signed_on           date,
  certification_type  text CHECK (char_length(certification_type) BETWEEN 2 AND 120),
  issuer              text CHECK (char_length(issuer) BETWEEN 2 AND 120),
  certificate_number  text CHECK (char_length(certificate_number) BETWEEN 2 AND 60),
  issued_on           date,
  valid_to            date,
  course_name         text CHECK (char_length(course_name) BETWEEN 2 AND 160),
  completed_on        date,
  evidence_ref        text NOT NULL CHECK (char_length(evidence_ref) BETWEEN 3 AND 512),
  recorded_by         text NOT NULL,
  recorded_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, connector_id) REFERENCES connector (tenant_id, id),
  CONSTRAINT connector_compliance_record_shape CHECK (
    CASE kind
      WHEN 'UNDERTAKING' THEN document_version IS NOT NULL AND signed_on IS NOT NULL
        AND certification_type IS NULL AND issuer IS NULL AND certificate_number IS NULL AND issued_on IS NULL AND valid_to IS NULL
        AND course_name IS NULL AND completed_on IS NULL
      WHEN 'CERTIFICATION' THEN certification_type IS NOT NULL AND issuer IS NOT NULL AND certificate_number IS NOT NULL
        AND issued_on IS NOT NULL AND valid_to IS NOT NULL AND valid_to > issued_on
        AND document_version IS NULL AND signed_on IS NULL AND course_name IS NULL AND completed_on IS NULL
      WHEN 'TRAINING' THEN course_name IS NOT NULL AND completed_on IS NOT NULL
        AND document_version IS NULL AND signed_on IS NULL AND certification_type IS NULL AND issuer IS NULL
        AND certificate_number IS NULL AND issued_on IS NULL AND valid_to IS NULL
    END
  )
);

CREATE INDEX IF NOT EXISTS connector_compliance_record_latest_idx
  ON connector_compliance_record (tenant_id, connector_id, kind, recorded_at DESC, id DESC);

DROP TRIGGER IF EXISTS connector_compliance_record_append_only ON connector_compliance_record;
CREATE TRIGGER connector_compliance_record_append_only
  BEFORE UPDATE OR DELETE ON connector_compliance_record
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'connector_compliance_record' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.connector_compliance_record');
  END IF;
END $$;

GRANT SELECT, INSERT ON connector_compliance_record TO dsa_app;   -- history is never rewritten
