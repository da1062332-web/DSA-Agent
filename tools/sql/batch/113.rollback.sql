-- Rollback migration 0113 (enquiry stage and reason masters, task P4-01).
-- Refuses while any lead has an enquiry outcome or a reason, any follow-up thread row exists, or any reason was added or edited by
-- a person (created_by or updated_by not the migration): removing them would lose why leads were lost, which needs a decision, not a
-- script. Otherwise it drops the two lead columns with their checks, foreign key and index, and both tables (the seeded defaults
-- go with reason_master). One transaction; run the verify script afterwards (every row then FAILs, as before the apply).
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE v_leads bigint := 0; v_thread bigint := 0; v_edited bigint := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'app' AND table_name = 'lead' AND column_name = 'enquiry_outcome') THEN
    EXECUTE 'SELECT count(*) FROM app.lead WHERE enquiry_outcome IS NOT NULL OR reason_id IS NOT NULL' INTO v_leads;
  END IF;
  IF to_regclass('app.lead_enquiry_history') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM app.lead_enquiry_history' INTO v_thread;
  END IF;
  IF to_regclass('app.reason_master') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*) FROM app.reason_master
                WHERE created_by <> 'SYSTEM:migration-0113' OR updated_by <> 'SYSTEM:migration-0113'$q$ INTO v_edited;
  END IF;
  IF v_leads > 0 OR v_thread > 0 OR v_edited > 0 THEN
    RAISE EXCEPTION 'Rollback 0113 refused: % leads with an outcome or reason, % follow-up thread rows, % reasons added or edited',
      v_leads, v_thread, v_edited;
  END IF;
END $$;

DROP TABLE IF EXISTS lead_enquiry_history;
DROP INDEX IF EXISTS lead_reason_idx;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_reason_fk;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_not_interested_reason_check;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_enquiry_outcome_check;
ALTER TABLE lead DROP COLUMN IF EXISTS reason_id;
ALTER TABLE lead DROP COLUMN IF EXISTS enquiry_outcome;
DROP TABLE IF EXISTS reason_master;

COMMIT;
