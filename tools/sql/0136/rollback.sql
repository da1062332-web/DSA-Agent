-- Roll back migration 0136 (the fraud and risk check, task P4-16). Owner: Prathamesh.
-- WRITES. Run inside the one-transaction wrapper, after a snapshot, and only with the application version that does not read these tables.
--
-- DATA LOSS: dropping the tables discards every fraud check (its band, hits, hold and override) and the whole negative list.
-- REFUSED, changing nothing, while either table holds a row: a fraud check is history that audit and an override depend on, and the negative list is
-- a decision the tenant made. Keep the objects in that case (the code simply stops using them).
-- When both tables are empty it removes what 0136 added: the two role grants and permission codes, the two tables, the guard function and the two
-- indexes on other lanes' tables. Idempotent when nothing is left to remove.
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE
  v_checks  bigint := 0;
  v_entries bigint := 0;
BEGIN
  IF to_regclass('app.fraud_check') IS NOT NULL THEN SELECT count(*) INTO v_checks FROM app.fraud_check; END IF;
  IF to_regclass('app.negative_list') IS NOT NULL THEN SELECT count(*) INTO v_entries FROM app.negative_list; END IF;
  IF v_checks > 0 OR v_entries > 0 THEN
    RAISE EXCEPTION 'migration 0136 rollback refused: % fraud check(s) and % negative-list entr(ies) exist. They are history and decisions; keep the objects.', v_checks, v_entries;
  END IF;
END $$;

DELETE FROM app.role_permission WHERE permission_code IN ('fraud.read', 'fraud.override');
DELETE FROM app.permission WHERE code IN ('fraud.read', 'fraud.override');

DROP TABLE IF EXISTS app.fraud_check;
DROP TABLE IF EXISTS app.negative_list;
DROP FUNCTION IF EXISTS app.fraud_check_guard();
DROP INDEX IF EXISTS app.loan_application_customer_created_idx;
DROP INDEX IF EXISTS app.customer_address_live_pincode_idx;

COMMIT;
