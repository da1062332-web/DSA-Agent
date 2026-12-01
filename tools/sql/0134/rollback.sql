-- Rollback migration 0134 (extracted fields and the INFECTED scan status on document versions, task P4-07).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- DATA LOSS: dropping the two columns discards every field read from a document since the apply (they can be read again from the files).
-- Stop the application FIRST: the P4-07 code writes the INFECTED status and the new columns.
--
-- REFUSED, changing nothing, while any version is INFECTED: the old list of statuses cannot hold it, and relabelling a virus as "held for
-- another reason" would hide it. Resolve those versions first (purge them, or restore from the snapshot).
-- A file that was held and then passed a re-scan keeps its new object key after the rollback; that is safe, because the application only
-- ever reads the key it finds in the row.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.document_version WHERE scan_status = 'INFECTED') THEN
    RAISE EXCEPTION 'rollback refused: a document version is INFECTED; the earlier status list cannot hold it';
  END IF;
END $$;

-- 1. The content guard back to its earlier body (it no longer names extracted, extracted_at or object_key).
CREATE OR REPLACE FUNCTION app.document_version_content_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['scan_status', 'review_status', 'valid_until', 'purged_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['scan_status', 'review_status', 'valid_until', 'purged_at']) THEN
    RAISE EXCEPTION 'document_version % is immutable', OLD.id USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- 2. The columns, with the constraints that name them.
ALTER TABLE app.document_version DROP CONSTRAINT IF EXISTS document_version_extracted_clean_check;
ALTER TABLE app.document_version DROP CONSTRAINT IF EXISTS document_version_extracted_pair_check;
ALTER TABLE app.document_version DROP CONSTRAINT IF EXISTS document_version_extracted_check;
ALTER TABLE app.document_version DROP COLUMN IF EXISTS extracted_at;
ALTER TABLE app.document_version DROP COLUMN IF EXISTS extracted;

-- 3. The scan status list without INFECTED, under the same constraint name (read from the live definition, never retyped).
DO $$
DECLARE
  v_name   text;
  v_def    text;
  v_values text[];
BEGIN
  SELECT k.conname::text, pg_get_constraintdef(k.oid) INTO v_name, v_def
    FROM pg_constraint k
   WHERE k.conrelid = 'app.document_version'::regclass AND k.contype = 'c'
     AND pg_get_constraintdef(k.oid) LIKE '%scan_status%' AND pg_get_constraintdef(k.oid) LIKE '%INFECTED%';
  IF v_name IS NOT NULL THEN
    SELECT array_agg(m[1] ORDER BY n) INTO v_values
      FROM regexp_matches(v_def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, n)
     WHERE m[1] <> 'INFECTED';
    EXECUTE format('ALTER TABLE app.document_version DROP CONSTRAINT %I', v_name);
    EXECUTE format(
      'ALTER TABLE app.document_version ADD CONSTRAINT %I CHECK (scan_status IN (%s))',
      v_name,
      (SELECT string_agg(quote_literal(u.v), ', ' ORDER BY u.ord) FROM unnest(v_values) WITH ORDINALITY AS u(v, ord))
    );
  END IF;
END $$;

COMMIT;
