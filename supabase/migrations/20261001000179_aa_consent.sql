-- Migration 0179 (owner: Vaibhav, task F-08 Account Aggregator consent for bank statements; built by Bhushan at the owner's request. The
-- task page names 0109, which is already used; 0179 is the next free number on 2026-12-08, after F-05 took 0178). Three changes, all additive:
--
--   1. aa_consent_request   one row per one-time Account Aggregator consent request for an application: the provider and its consent
--                           handle (vendor_ref), the status (PENDING, APPROVED, REJECTED, EXPIRED), the statement period asked for
--                           (range_from, range_to) and until when the request can be used (expires_at). Nothing else is kept: no
--                           account number, no AA handle of the customer, no fetched data. The customer's consent the request relied on
--                           is consent_record_id (purpose BANK_STATEMENT_AA). One PENDING or APPROVED request per application at a time.
--   2. consent_record.purpose gains BANK_STATEMENT_AA. The purpose CHECK is found by its definition, its current values are read from it
--                           and the new value is appended (as 0130 and 0133 do), so every purpose already allowed stays allowed.
--   3. bank_statement_analysis.aa_consent_request_id  an analysis whose statements came through the Account Aggregator names its consent
--                           request and has no document versions (the fetched data is handed to the analysis and not stored). An analysis
--                           of uploaded statements keeps its rule of 1 to 24 versions. The cardinality CHECK of 0106 is found by its
--                           definition and replaced by one that says both.
--
-- No new permission: starting a request is bank_analysis.run and reading it is bank_analysis.read (both from 0106 and 0133).
-- Retention follows the analysis (owner decision 2026-11-30): kept as long as the loan application; dsa_app has no DELETE.
-- Idempotent: every step checks before it changes.

SET search_path = app, extensions, public;

-- 1. The consent request table --------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS aa_consent_request (                 -- F-08
  id                  text PRIMARY KEY CHECK (id ~ '^aac_[0-9A-Za-z]{10,60}$'),
  tenant_id           text NOT NULL REFERENCES tenant(id),
  application_id      text NOT NULL,
  customer_id         text NOT NULL,
  consent_record_id   text NOT NULL REFERENCES consent_record(id),
  vendor              text NOT NULL CHECK (vendor ~ '^[A-Z0-9_]{2,40}$'),
  vendor_ref          text NOT NULL CHECK (char_length(vendor_ref) BETWEEN 1 AND 200),
  status              text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
  range_from          date NOT NULL,
  range_to            date NOT NULL,
  expires_at          timestamptz NOT NULL,
  decided_at          timestamptz,
  fetched_at          timestamptz,
  lock_version        integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id),
  CONSTRAINT aa_consent_request_range_check CHECK (range_from <= range_to AND range_to - range_from <= 731),
  -- A decision has its time; a pending request has none. Data is fetched only on an approved request.
  CONSTRAINT aa_consent_request_decided_check CHECK ((status = 'PENDING') = (decided_at IS NULL)),
  CONSTRAINT aa_consent_request_fetched_check CHECK (fetched_at IS NULL OR status = 'APPROVED')
);

-- One consent handle names one request, so a repeated callback finds the same row.
CREATE UNIQUE INDEX IF NOT EXISTS aa_consent_request_vendor_ref_uq ON aa_consent_request (tenant_id, vendor, vendor_ref);
-- At most one live (PENDING or APPROVED and not yet fetched) request per application.
CREATE UNIQUE INDEX IF NOT EXISTS aa_consent_request_live_uq
  ON aa_consent_request (tenant_id, application_id) WHERE status = 'PENDING' OR (status = 'APPROVED' AND fetched_at IS NULL);
CREATE INDEX IF NOT EXISTS aa_consent_request_app_idx ON aa_consent_request (tenant_id, application_id, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'aa_consent_request'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('aa_consent_request');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'aa_consent_request_touch') THEN
    CREATE TRIGGER aa_consent_request_touch BEFORE UPDATE ON aa_consent_request FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON aa_consent_request TO dsa_app;

-- 2. Consent purpose BANK_STATEMENT_AA: append it, keeping every value already allowed -----------------------------------------------
DO $$
DECLARE
  v_n      integer;
  v_name   text;
  v_def    text;
  v_values text[];
BEGIN
  SELECT count(*), min(c.name), min(c.def) INTO v_n, v_name, v_def
    FROM (SELECT k.conname::text AS name, pg_get_constraintdef(k.oid) AS def
            FROM pg_constraint k
           WHERE k.conrelid = 'app.consent_record'::regclass AND k.contype = 'c') c
   WHERE c.def LIKE '%''CONTACT''%' AND c.def LIKE '%''MARKETING''%' AND c.def NOT LIKE '%purpose_target%';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Migration 0179 refused: expected exactly one CHECK on app.consent_record.purpose, found %', v_n;
  END IF;
  IF v_def NOT LIKE '%''BANK_STATEMENT_AA''%' THEN
    SELECT array_agg(m[1] ORDER BY n) INTO v_values
      FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
    IF v_values IS NULL OR NOT (v_values @> ARRAY['CONTACT', 'MARKETING'])
       OR EXISTS (SELECT 1 FROM unnest(v_values) AS v WHERE v !~ '^[A-Z_]+$') THEN
      RAISE EXCEPTION 'Migration 0179 refused: the purpose list of constraint % is not a list of quoted names', v_name;
    END IF;
    EXECUTE format('ALTER TABLE app.consent_record DROP CONSTRAINT %I', v_name);
    EXECUTE format('ALTER TABLE app.consent_record ADD CONSTRAINT %I CHECK (purpose IN (%s))', v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.o)
         FROM unnest(v_values || 'BANK_STATEMENT_AA'::text) WITH ORDINALITY AS u(v, o)));
  END IF;
END $$;

-- 3. An analysis may come from an AA consent request instead of uploaded statements ---------------------------------------------------
ALTER TABLE bank_statement_analysis ADD COLUMN IF NOT EXISTS aa_consent_request_id text;

DO $$
DECLARE v_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.bank_statement_analysis'::regclass
                    AND conname = 'bank_statement_analysis_aa_consent_fk') THEN
    ALTER TABLE app.bank_statement_analysis ADD CONSTRAINT bank_statement_analysis_aa_consent_fk
      FOREIGN KEY (tenant_id, aa_consent_request_id) REFERENCES app.aa_consent_request (tenant_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.bank_statement_analysis'::regclass
                    AND conname = 'bank_statement_analysis_source_check') THEN
    SELECT c.conname INTO v_name
      FROM pg_constraint c
     WHERE c.conrelid = 'app.bank_statement_analysis'::regclass AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%cardinality(document_version_ids)%';
    IF v_name IS NULL THEN
      RAISE EXCEPTION 'Migration 0179: the bank_statement_analysis document_version_ids check was not found';
    END IF;
    EXECUTE format('ALTER TABLE app.bank_statement_analysis DROP CONSTRAINT %I', v_name);
    ALTER TABLE app.bank_statement_analysis ADD CONSTRAINT bank_statement_analysis_source_check CHECK (
      (aa_consent_request_id IS NULL AND cardinality(document_version_ids) BETWEEN 1 AND 24)
      OR (aa_consent_request_id IS NOT NULL AND cardinality(document_version_ids) = 0));
  END IF;
END $$;

-- One analysis per consent request: the consent is one-time, so its data is analysed once.
CREATE UNIQUE INDEX IF NOT EXISTS bank_statement_analysis_aa_uq
  ON bank_statement_analysis (tenant_id, aa_consent_request_id) WHERE aa_consent_request_id IS NOT NULL;
