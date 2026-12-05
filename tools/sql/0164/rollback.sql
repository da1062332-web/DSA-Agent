-- Rollback migration 0164: puts 0072's party guard back as it was (no DELETE at all). It does not restore 0149's second trigger on
-- application_party, which refused the co-applicant removal of API-APP-006. After this, undo of an imported application fails on its
-- parties (IN_USE is not reported; the call errors), so undo application batches first or roll back 0149 as well.
SET search_path = app, extensions, public;

CREATE OR REPLACE FUNCTION app.application_party_remove_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'application_party rows are never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.removed_at IS NOT NULL
     OR (to_jsonb(NEW) - ARRAY['removed_at', 'removed_by']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['removed_at', 'removed_by']) THEN
    RAISE EXCEPTION 'application_party % can only be marked removed, once', OLD.id USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
