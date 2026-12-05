-- Migration 0164: correction to 0149 (F-02 import of existing data). Owner: Bhushan (imports lane); number taken 2026-12-05, the
-- first after the highest, 0163, that no lane reserved.
--
-- 0149 meant to replace the append-only guard on application_party with one that lets undo_import_record remove an imported
-- application's parties. But since 0072 (API-APP-006) application_party has carried application_party_remove_only, not the original
-- application_party_append_only: a party may be marked removed (removed_at, removed_by) once, and never deleted. 0149 dropped a trigger
-- that was already gone and added application_party_append_only_import beside 0072's, so the table carried two guards:
--   - marking a co-applicant or guarantor removed failed, because the new guard refuses every UPDATE;
--   - undo of an imported application still failed, because 0072's guard refuses every DELETE.
--
-- This drops the 0149 trigger from application_party and teaches 0072's guard the one exception 0149 intended: a DELETE made by
-- undo_import_record for the application it is removing (the transaction-local setting app.import_undo_record names it). Everything
-- else is as 0072 left it: a removal is recorded once, nothing else in the row changes, no other DELETE.
-- The two status-history tables keep 0149's guard, which was right for them.
--
-- Changes no row. Re-runnable.
SET search_path = app, extensions, public;

CREATE OR REPLACE FUNCTION app.application_party_remove_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF nullif(current_setting('app.import_undo_record', true), '') = OLD.application_id THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'application_party rows are never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.removed_at IS NOT NULL
     OR (to_jsonb(NEW) - ARRAY['removed_at', 'removed_by']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['removed_at', 'removed_by']) THEN
    RAISE EXCEPTION 'application_party % can only be marked removed, once', OLD.id USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS application_party_append_only_import ON app.application_party;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'application_party_remove_only' AND NOT tgisinternal) THEN
    CREATE TRIGGER application_party_remove_only BEFORE UPDATE OR DELETE ON app.application_party
      FOR EACH ROW EXECUTE FUNCTION app.application_party_remove_only();
  END IF;
END $$;
