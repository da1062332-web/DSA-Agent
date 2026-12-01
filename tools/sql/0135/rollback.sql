-- Rollback migration 0135 (DLT ids and email subject on templates, drip campaigns, the stage-message switch, task P4-08).
-- WRITES. Run inside the one-transaction wrapper, after a snapshot.
--
-- DATA LOSS: dropping the drip tables discards every campaign, its steps and who was enrolled when, and dropping the three template columns
-- discards every DLT registration and email subject entered since the apply. Stop the application (or switch the tenant flag off) FIRST: a
-- stage message already sent stays in `message`, but the stop reasons that explain why a customer stopped getting a drip are lost.
--
-- REFUSED, changing nothing, while an APPROVED email template holds a subject: that subject is the text the customer was sent, and an approved
-- template is immutable, so it must not silently disappear. Archive the template (new version without a subject) or restore from the snapshot.
BEGIN;
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.message_template WHERE status = 'APPROVED' AND channel = 'EMAIL' AND to_jsonb(message_template) ->> 'subject' IS NOT NULL) THEN
    RAISE EXCEPTION 'rollback refused: an APPROVED email template holds a subject; it is immutable and is the text customers were sent';
  END IF;
END $$;

-- 1. The drip tables (children first).
DROP TABLE IF EXISTS app.drip_enrolment;
DROP TABLE IF EXISTS app.drip_step;
DROP TABLE IF EXISTS app.drip_campaign;

-- 2. The template guard back to its earlier body (it no longer names the subject), then the columns.
CREATE OR REPLACE FUNCTION app.message_template_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'APPROVED' THEN
    IF NEW.body IS DISTINCT FROM OLD.body OR NEW.variables IS DISTINCT FROM OLD.variables OR NEW.code IS DISTINCT FROM OLD.code THEN
      RAISE EXCEPTION 'Approved template % version % is immutable; create a new version to modify content', OLD.code, OLD.version USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER TABLE app.message_template DROP CONSTRAINT IF EXISTS message_template_subject_check;
ALTER TABLE app.message_template DROP CONSTRAINT IF EXISTS message_template_dlt_template_id_check;
ALTER TABLE app.message_template DROP CONSTRAINT IF EXISTS message_template_dlt_entity_id_check;
ALTER TABLE app.message_template DROP COLUMN IF EXISTS subject;
ALTER TABLE app.message_template DROP COLUMN IF EXISTS dlt_template_id;
ALTER TABLE app.message_template DROP COLUMN IF EXISTS dlt_entity_id;

-- 3. The switch. A tenant's own override goes with it (it names a flag that no longer exists).
DELETE FROM app.tenant_feature_flag WHERE key = 'messaging.stage_events';
DELETE FROM app.feature_flag WHERE key = 'messaging.stage_events' AND scope = 'TENANT';

COMMIT;
