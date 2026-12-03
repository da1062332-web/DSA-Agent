-- Rollback migration 0114 (lead-capture connectors and lead scoring, task P4-02).
-- Refuses while any connector or event exists, or any lead came from FACEBOOK, GOOGLE_ADS or JUSTDIAL: removing them would lose
-- where leads came from, which needs a decision, not a script. Scores are derived data and go with their columns. Otherwise it drops
-- the resolver, puts touch_row() back on lead, drops the score columns with their check and index, both tables, and narrows
-- lead.source to its seven older values. One transaction; run the verify script afterwards (every row then FAILs, as before the apply).
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE v_connectors bigint := 0; v_events bigint := 0; v_leads bigint := 0;
BEGIN
  IF to_regclass('app.lead_source_connector') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM app.lead_source_connector' INTO v_connectors;
  END IF;
  IF to_regclass('app.lead_source_event') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM app.lead_source_event' INTO v_events;
  END IF;
  SELECT count(*) INTO v_leads FROM app.lead WHERE source IN ('FACEBOOK', 'GOOGLE_ADS', 'JUSTDIAL');
  IF v_connectors > 0 OR v_events > 0 OR v_leads > 0 THEN
    RAISE EXCEPTION 'Rollback 0114 refused: % connectors, % events, % leads from an ad platform', v_connectors, v_events, v_leads;
  END IF;
END $$;

DROP FUNCTION IF EXISTS resolve_lead_source_connector(text);
DROP TRIGGER IF EXISTS lead_touch ON lead;
CREATE TRIGGER lead_touch BEFORE UPDATE ON lead FOR EACH ROW EXECUTE FUNCTION touch_row();
DROP FUNCTION IF EXISTS lead_touch_row();
DROP INDEX IF EXISTS lead_score_idx;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_score_check;
ALTER TABLE lead DROP COLUMN IF EXISTS score_updated_at;
ALTER TABLE lead DROP COLUMN IF EXISTS score_reasons;
ALTER TABLE lead DROP COLUMN IF EXISTS score;
DROP TABLE IF EXISTS lead_source_event;
DROP TABLE IF EXISTS lead_source_connector;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_source_check;
ALTER TABLE lead ADD CONSTRAINT lead_source_check
  CHECK (source IN ('WALK_IN','PHONE','WEBSITE','REFERRAL','CAMPAIGN','API','OTHER'));

COMMIT;
