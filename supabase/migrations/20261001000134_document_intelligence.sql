-- Migration 0134 (owner: Prathamesh, task P4-07 of the multi-lender plan): document storage and intelligence. Not applied to hosted.
-- Why: a document that is scanned, stored in a bucket and read by a machine needs somewhere to keep what was read, a way to say "this file
-- carried a virus" apart from "this file was held for another reason", and a way for a held file that passes a second scan to move to the
-- store that serves files. Nothing here reads, changes or removes a row.
--
-- What it does (additive; one function body is replaced and one CHECK list is widened, both from their own current definitions):
--   1. document_version gains `extracted` (jsonb, the MASKED fields read from the document: a PAN as ABCDE****F, a name, a bank name, a
--      statement period) and `extracted_at`. Defence in depth, because the application is not the only door: a CHECK refuses anything that is
--      not an object, any run of 9 or more digits, anything shaped like a full PAN, anything shaped like an Aadhaar number (4+4+4 digits), and
--      any extraction on a version that is not CLEAN. `extracted` and `extracted_at` are set together or not at all.
--   2. document_version.scan_status also accepts INFECTED (a scanner found malware), next to PENDING, CLEAN and QUARANTINED (held for any other
--      reason). The list is read from the existing constraint and INFECTED appended, never retyped, and the migration refuses, changing
--      nothing, when it does not find exactly one CHECK on scan_status.
--   3. The content guard of a version is replaced (CREATE OR REPLACE). Same rule as before (a version's content never changes; only its scan
--      and review state, validity and purge marker move), plus: `extracted` and `extracted_at` may change, and `object_key` may change ONLY
--      when a held file (QUARANTINED or INFECTED) passes a re-scan and becomes CLEAN, which is the moment its bytes move from the quarantine
--      store to the store that serves files. In every other update the object key, the hash and the size stay as they were.
--
-- Idempotent: a second run changes nothing. Apply it BEFORE the application code of P4-07 is deployed (the API reads and writes the new
-- columns and the INFECTED status). It is independent of migration 0135 and sorts before it.

SET search_path = app, extensions, public;

-- 1. extracted fields ----------------------------------------------------------------------------------------------------------------
ALTER TABLE document_version ADD COLUMN IF NOT EXISTS extracted jsonb;
ALTER TABLE document_version ADD COLUMN IF NOT EXISTS extracted_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.document_version'::regclass AND conname = 'document_version_extracted_check') THEN
    ALTER TABLE document_version ADD CONSTRAINT document_version_extracted_check
      CHECK (extracted IS NULL OR (
        jsonb_typeof(extracted) = 'object'
        AND extracted::text !~ '[0-9]{9,}'
        AND extracted::text !~ '[0-9]{4}[ -]?[0-9]{4}[ -]?[0-9]{4}'
        AND extracted::text !~ '[A-Z]{5}[0-9]{4}[A-Z]'
      ));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.document_version'::regclass AND conname = 'document_version_extracted_pair_check') THEN
    ALTER TABLE document_version ADD CONSTRAINT document_version_extracted_pair_check
      CHECK ((extracted IS NULL) = (extracted_at IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app.document_version'::regclass AND conname = 'document_version_extracted_clean_check') THEN
    ALTER TABLE document_version ADD CONSTRAINT document_version_extracted_clean_check
      CHECK (extracted IS NULL OR scan_status = 'CLEAN');
  END IF;
END $$;

-- 2. scan_status accepts INFECTED ----------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_found  integer;
  v_name   text;
  v_def    text;
  v_values text[];
BEGIN
  SELECT count(*), min(k.conname::text), min(pg_get_constraintdef(k.oid))
    INTO v_found, v_name, v_def
    FROM pg_constraint k
   WHERE k.conrelid = 'app.document_version'::regclass
     AND k.contype = 'c'
     AND pg_get_constraintdef(k.oid) LIKE '%scan_status%'
     AND pg_get_constraintdef(k.oid) LIKE '%PENDING%'
     AND pg_get_constraintdef(k.oid) LIKE '%QUARANTINED%';
  IF v_found <> 1 THEN
    RAISE EXCEPTION 'migration 0134 refused: expected exactly one CHECK on app.document_version.scan_status, found %', v_found;
  END IF;

  IF v_def NOT LIKE '%''INFECTED''%' THEN
    SELECT array_agg(m[1] ORDER BY n)
      INTO v_values
      FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n);
    IF v_values IS NULL
       OR NOT (v_values @> ARRAY['PENDING', 'CLEAN', 'QUARANTINED'])
       OR EXISTS (SELECT 1 FROM unnest(v_values) AS v WHERE v !~ '^[A-Z_]+$') THEN
      RAISE EXCEPTION 'migration 0134 refused: the status list of constraint % is not the expected list of quoted names', v_name;
    END IF;
    EXECUTE format('ALTER TABLE app.document_version DROP CONSTRAINT %I', v_name);
    EXECUTE format(
      'ALTER TABLE app.document_version ADD CONSTRAINT %I CHECK (scan_status IN (%s))',
      v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.ord)
         FROM unnest(v_values || 'INFECTED'::text) WITH ORDINALITY AS u(v, ord))
    );
  END IF;
END $$;

-- 3. the content guard ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION document_version_content_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A held file that passes a re-scan moves from the quarantine store to the store that serves files, so its object key changes then, and
  -- only then. Everything else about the version (hash, size, name, type) is still fixed.
  IF OLD.scan_status IN ('QUARANTINED', 'INFECTED') AND NEW.scan_status = 'CLEAN' THEN
    IF (to_jsonb(NEW) - ARRAY['scan_status', 'review_status', 'valid_until', 'purged_at', 'extracted', 'extracted_at', 'object_key'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['scan_status', 'review_status', 'valid_until', 'purged_at', 'extracted', 'extracted_at', 'object_key']) THEN
      RAISE EXCEPTION 'document_version % is immutable', OLD.id USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- A version's content never changes: only its scan and review state, validity, purge marker and the fields read from it move.
  IF (to_jsonb(NEW) - ARRAY['scan_status', 'review_status', 'valid_until', 'purged_at', 'extracted', 'extracted_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['scan_status', 'review_status', 'valid_until', 'purged_at', 'extracted', 'extracted_at']) THEN
    RAISE EXCEPTION 'document_version % is immutable', OLD.id USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
