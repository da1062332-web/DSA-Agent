-- Migration 0176 (owner: Vaibhav, privacy lane with Dev 1's review; number taken 2026-12-08, the next after 0175). Step 7a of the RBI
-- readiness plan: a register of personal data breaches (DPDP Act 2023, s.8(6), and the DPDP Rules 2025, in force 13 May 2027).
--
-- On a personal data breach the Data Fiduciary intimates the Data Protection Board without delay, gives the Board a detailed report within
-- 72 hours of becoming aware, and informs each affected Data Principal. A DSA also tells the lenders whose customers are affected. M-109
-- dropped the old security incident table (incident_record) with its feature; nothing recorded a breach or those deadlines since.
--
-- data_breach: one row per breach, updated as it is handled (status DETECTED → CONTAINED → CLOSED), with the moment each notice went out.
-- The 72-hour deadline is computed by the API from detected_at. A breach is closed only after the Board was intimated and given the report,
-- and the affected people were told (or none were affected). No personal data is kept here: a description and counts, not the records.
-- Permissions: privacy.manage (who handles data-principal requests), so no grant or role change. Additive, idempotent.
-- Verify: tools/sql/0176/verify.sql. Rollback: tools/sql/0176/rollback.sql (refuses while any breach is recorded).

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS data_breach (
  id                      text PRIMARY KEY,
  tenant_id               text NOT NULL REFERENCES tenant(id),
  title                   text NOT NULL CHECK (char_length(title) BETWEEN 5 AND 200),
  description             text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 2000),
  severity                text NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  data_categories         text[] NOT NULL CHECK (cardinality(data_categories) >= 1
                            AND data_categories <@ ARRAY['IDENTITY','CONTACT','FINANCIAL','DOCUMENTS','CREDIT','OTHER']::text[]),
  affected_estimate       integer CHECK (affected_estimate IS NULL OR affected_estimate >= 0),
  occurred_at             timestamptz,
  detected_at             timestamptz NOT NULL,
  status                  text NOT NULL DEFAULT 'DETECTED' CHECK (status IN ('DETECTED', 'CONTAINED', 'CLOSED')),
  containment_note        text CHECK (containment_note IS NULL OR char_length(containment_note) <= 1000),
  board_intimated_at      timestamptz,
  board_report_at         timestamptz,
  principals_notified_at  timestamptz,
  lenders_notified_at     timestamptz,
  closure_note            text CHECK (closure_note IS NULL OR char_length(closure_note) <= 1000),
  closed_at               timestamptz,
  lock_version            integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  CHECK (occurred_at IS NULL OR occurred_at <= detected_at),
  CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL)),
  CHECK (status <> 'CLOSED' OR (closure_note IS NOT NULL AND board_intimated_at IS NOT NULL AND board_report_at IS NOT NULL
                                AND (principals_notified_at IS NOT NULL OR affected_estimate = 0)))
);

CREATE INDEX IF NOT EXISTS data_breach_list_idx ON data_breach (tenant_id, detected_at DESC, id DESC);

DROP TRIGGER IF EXISTS data_breach_touch ON data_breach;
CREATE TRIGGER data_breach_touch BEFORE UPDATE ON data_breach FOR EACH ROW EXECUTE FUNCTION touch_row();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'data_breach' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.data_breach');
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON data_breach TO dsa_app;   -- a breach record is never deleted
