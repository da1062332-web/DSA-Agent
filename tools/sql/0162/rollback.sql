-- Roll back migration 0162 (the API's signed-out session check; manual test re-test 7 of 2026-12-03, AUTH-03, DEF-23). Owner: Prathamesh.
-- WRITES. Run inside the one-transaction wrapper.
--
-- Drops the function. The API keeps working without it: it logs a warning and skips the check, so the tokens of signed-out sessions are
-- accepted again until they expire (the behaviour before 0162). No data is held by the function, so nothing is lost. Idempotent.
BEGIN;
SET search_path = app, extensions, public;

DROP FUNCTION IF EXISTS app.auth_session_active(uuid, uuid);

COMMIT;
