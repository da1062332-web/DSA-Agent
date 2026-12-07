-- Rollback migration 0171. Drops the visit_plan table and its rows. Refuses when any plan exists, because the table is the only place the
-- plans live: take a copy (pg_dump of app.visit_plan) and clear the rows deliberately first. The activities a DONE visit created are
-- ordinary activity rows and are not touched.
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('app.visit_plan') IS NOT NULL AND EXISTS (SELECT 1 FROM app.visit_plan) THEN
    RAISE EXCEPTION 'Refusing to roll back 0171: app.visit_plan holds rows. Copy them out and delete them first.';
  END IF;
END $$;

DROP TABLE IF EXISTS app.visit_plan;
