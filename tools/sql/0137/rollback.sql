-- Rollback migration 0137 (the lender API connection, task P4-11).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- DATA LOSS: dropping the table discards every lender's API connection: its provider, vault reference, endpoint, status map and webhook path. A
-- lender that was pushing cases or sending status by webhook keeps calling a path that no longer resolves (every call is refused with 401), so
-- stop the application (or switch the connections off) FIRST. Cases that were pushed keep the lender reference and every status they moved to:
-- that is in lender_case and lender_case_status_history, which this does not touch.
--
-- REFUSED, changing nothing, while any connection is active: switch each off first (PUT /v1/lenders/{id}/api-connection with active false), so
-- no lender is left sending status to an endpoint that is about to disappear.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('app.lender_api_connection') IS NOT NULL
     AND EXISTS (SELECT 1 FROM app.lender_api_connection WHERE active) THEN
    RAISE EXCEPTION 'rollback refused: a lender API connection is still active; switch every connection off first';
  END IF;
END $$;

DROP FUNCTION IF EXISTS app.resolve_lender_api_entry(text);
DROP TABLE IF EXISTS app.lender_api_connection;
DROP FUNCTION IF EXISTS app.lender_api_status_map_ok(jsonb);

COMMIT;
