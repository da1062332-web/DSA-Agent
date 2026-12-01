-- Rollback migration 0112 (connector parent and split, task P2-03).
-- Refuses while any of the new data is in use: a connector with a parent or a split rate, or a payable that is an override (level above 0).
-- Dropping those would erase who earns what, which needs a decision, not a script. Otherwise it drops the triggers, constraints,
-- indexes and the empty columns. One transaction; run the verify script afterwards (its rows then FAIL, as before the apply).
BEGIN;
SET search_path = app, extensions, public;

DO $$
DECLARE v_tree bigint; v_overrides bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'connector' AND column_name = 'parent_connector_id') THEN
    EXECUTE 'SELECT count(*) FROM app.connector WHERE parent_connector_id IS NOT NULL OR split_share_rate IS NOT NULL OR parent_override_rate IS NOT NULL' INTO v_tree;
    IF v_tree > 0 THEN
      RAISE EXCEPTION 'Rollback 0112 refused: % connectors have a parent or a split rate', v_tree;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'commission_payable' AND column_name = 'split_level') THEN
    EXECUTE 'SELECT count(*) FROM app.commission_payable WHERE split_level > 0 OR split_kind <> ''DIRECT''' INTO v_overrides;
    IF v_overrides > 0 THEN
      RAISE EXCEPTION 'Rollback 0112 refused: % commission payables are override lines', v_overrides;
    END IF;
  END IF;
END $$;

DROP TRIGGER IF EXISTS commission_payable_share_guard_trg ON commission_payable;
DROP FUNCTION IF EXISTS commission_payable_share_guard();
DROP TRIGGER IF EXISTS connector_parent_guard_trg ON connector;
DROP FUNCTION IF EXISTS connector_parent_guard();

DROP INDEX IF EXISTS commission_payable_calculation_idx;
DROP INDEX IF EXISTS connector_parent_idx;

ALTER TABLE commission_payable DROP CONSTRAINT IF EXISTS commission_payable_share_rate_bounds;
ALTER TABLE commission_payable DROP CONSTRAINT IF EXISTS commission_payable_split_kind_level;
ALTER TABLE commission_payable DROP CONSTRAINT IF EXISTS commission_payable_split_kind_check;
ALTER TABLE commission_payable DROP CONSTRAINT IF EXISTS commission_payable_split_level_check;
ALTER TABLE commission_payable DROP COLUMN IF EXISTS split_kind;
ALTER TABLE commission_payable DROP COLUMN IF EXISTS split_level;
ALTER TABLE commission_payable DROP COLUMN IF EXISTS source_connector_id;

ALTER TABLE connector DROP CONSTRAINT IF EXISTS connector_override_needs_parent;
ALTER TABLE connector DROP CONSTRAINT IF EXISTS connector_share_plus_override_max;
ALTER TABLE connector DROP CONSTRAINT IF EXISTS connector_override_bounds;
ALTER TABLE connector DROP CONSTRAINT IF EXISTS connector_split_share_bounds;
ALTER TABLE connector DROP CONSTRAINT IF EXISTS connector_not_own_parent;
ALTER TABLE connector DROP CONSTRAINT IF EXISTS connector_parent_fk;
ALTER TABLE connector DROP COLUMN IF EXISTS parent_override_rate;
ALTER TABLE connector DROP COLUMN IF EXISTS split_share_rate;
ALTER TABLE connector DROP COLUMN IF EXISTS parent_connector_id;

COMMIT;
