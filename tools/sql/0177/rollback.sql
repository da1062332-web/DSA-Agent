-- Rollback migration 0177. Drops the three feedback tables. Refuses when a feedback request exists, because the tables are the only place the
-- requests and the customers' answers live: take a copy (pg_dump of app.feedback_request and app.feedback_response) and clear the rows
-- deliberately first. The setting rows are dropped with their table: every tenant then reads as switched off. A FEEDBACK_REQUEST job still
-- waiting in the job queue finds no table and fails; delete those jobs first (job_type = 'FEEDBACK_REQUEST').
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF to_regclass('app.feedback_request') IS NOT NULL AND EXISTS (SELECT 1 FROM app.feedback_request) THEN
    RAISE EXCEPTION 'Refusing to roll back 0177: app.feedback_request holds rows. Copy them out and delete them first.';
  END IF;
END $$;

DROP TABLE IF EXISTS app.feedback_response;
DROP TABLE IF EXISTS app.feedback_request;
DROP TABLE IF EXISTS app.feedback_setting;
