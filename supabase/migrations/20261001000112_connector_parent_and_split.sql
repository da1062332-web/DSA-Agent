-- Migration 0112 (owner: Bhushan, task P2-03 of the multi-lender plan): Sub-DSA chain with split commission.
-- Why: a master DSA brings in sub-agents (connectors). When a loan is disbursed on a sub-agent's lead, the lender pays the
-- DSA once; that money is split: the sub-agent takes a direct share, each parent up the chain takes an override, and the DSA
-- keeps the rest. Until now `connector` had no parent, and one payable was written per calculation, for one connector.
--
--   connector                gains parent_connector_id (same-tenant FK, no self parent), split_share_rate (the connector's
--                            direct share of the commission on its own leads) and parent_override_rate (what its parent
--                            earns on this connector's leads). Both rates are fractions of the lender commission, 0 to 1.
--   commission_payable       gains source_connector_id (whose lead earned it), split_level (0 for the lead's own connector,
--                            1 for its parent, and so on) and split_kind (DIRECT or OVERRIDE). Existing rows read as
--                            DIRECT at level 0, which is what they were.
--
-- Worked example: Rao (share 60%) is Mehta's sub-agent, and Rao's parent_override_rate is 10%. A 10,000.00 commission on
-- Rao's lead becomes a payable of 6,000.00 for Rao and 1,000.00 for Mehta; the DSA keeps 3,000.00.
--
-- Invariants held by the database, not only by the service:
--   * a connector is never its own parent, and the parent chain has no cycle and is at most 5 levels deep (trigger);
--   * a parent is in the same tenant (composite foreign key);
--   * share_rate and override_rate are each between 0 and 1, and a connector's own share plus its override is at most 1;
--   * a parent_override_rate needs a parent;
--   * the payables of one calculation never add up to more than 100% of it (trigger on commission_payable).
-- The remainder after rounding every payable down to the paise stays with the DSA; it is not stored, it is gross minus payables.
--
-- No existing row is rewritten. Idempotent: re-running it leaves the same definitions. Not applied to hosted.

SET search_path = app, extensions, public;

-- 1. The tree and the rates on connector ---------------------------------------------------------------------------------

ALTER TABLE connector ADD COLUMN IF NOT EXISTS parent_connector_id text;
ALTER TABLE connector ADD COLUMN IF NOT EXISTS split_share_rate    numeric(8,6);
ALTER TABLE connector ADD COLUMN IF NOT EXISTS parent_override_rate numeric(8,6);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connector_parent_fk') THEN
    ALTER TABLE connector ADD CONSTRAINT connector_parent_fk
      FOREIGN KEY (tenant_id, parent_connector_id) REFERENCES connector (tenant_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connector_not_own_parent') THEN
    ALTER TABLE connector ADD CONSTRAINT connector_not_own_parent
      CHECK (parent_connector_id IS NULL OR parent_connector_id <> id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connector_split_share_bounds') THEN
    ALTER TABLE connector ADD CONSTRAINT connector_split_share_bounds
      CHECK (split_share_rate IS NULL OR (split_share_rate >= 0 AND split_share_rate <= 1));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connector_override_bounds') THEN
    ALTER TABLE connector ADD CONSTRAINT connector_override_bounds
      CHECK (parent_override_rate IS NULL OR (parent_override_rate >= 0 AND parent_override_rate <= 1));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connector_share_plus_override_max') THEN
    ALTER TABLE connector ADD CONSTRAINT connector_share_plus_override_max
      CHECK (coalesce(split_share_rate, 0) + coalesce(parent_override_rate, 0) <= 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'connector_override_needs_parent') THEN
    ALTER TABLE connector ADD CONSTRAINT connector_override_needs_parent
      CHECK (parent_override_rate IS NULL OR parent_connector_id IS NOT NULL);
  END IF;
END $$;

-- The downline of a connector is read by parent, so the parent column is indexed.
CREATE INDEX IF NOT EXISTS connector_parent_idx
  ON connector (tenant_id, parent_connector_id) WHERE parent_connector_id IS NOT NULL;

-- 2. No cycle, bounded depth ---------------------------------------------------------------------------------------------
-- Walks up from the proposed parent. Reaching the row being written means a cycle. More than 5 ancestors above the row means
-- the chain is too deep (commission_payable.split_level is capped at 5 to match). Runs only when the parent changes.

CREATE OR REPLACE FUNCTION connector_parent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_cursor text := NEW.parent_connector_id;
  v_depth  integer := 0;
BEGIN
  IF NEW.parent_connector_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.parent_connector_id IS NOT DISTINCT FROM OLD.parent_connector_id THEN
    RETURN NEW;
  END IF;
  WHILE v_cursor IS NOT NULL LOOP
    v_depth := v_depth + 1;
    IF v_cursor = NEW.id THEN
      RAISE EXCEPTION 'connector % would become its own ancestor', NEW.id USING ERRCODE = '23514';
    END IF;
    IF v_depth > 5 THEN
      RAISE EXCEPTION 'connector % would sit more than 5 levels below the top of its chain', NEW.id USING ERRCODE = '23514';
    END IF;
    SELECT parent_connector_id INTO v_cursor FROM connector
     WHERE tenant_id = NEW.tenant_id AND id = v_cursor;
  END LOOP;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'connector_parent_guard_trg' AND tgrelid = 'app.connector'::regclass) THEN
    CREATE TRIGGER connector_parent_guard_trg
      BEFORE INSERT OR UPDATE OF parent_connector_id ON connector
      FOR EACH ROW EXECUTE FUNCTION connector_parent_guard();
  END IF;
END $$;

-- 3. One payable per level -----------------------------------------------------------------------------------------------

ALTER TABLE commission_payable ADD COLUMN IF NOT EXISTS source_connector_id text;
ALTER TABLE commission_payable ADD COLUMN IF NOT EXISTS split_level smallint NOT NULL DEFAULT 0;
ALTER TABLE commission_payable ADD COLUMN IF NOT EXISTS split_kind  text NOT NULL DEFAULT 'DIRECT';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commission_payable_split_level_check') THEN
    ALTER TABLE commission_payable ADD CONSTRAINT commission_payable_split_level_check
      CHECK (split_level >= 0 AND split_level <= 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commission_payable_split_kind_check') THEN
    ALTER TABLE commission_payable ADD CONSTRAINT commission_payable_split_kind_check
      CHECK (split_kind IN ('DIRECT', 'OVERRIDE'));
  END IF;
  -- Level 0 is the lead's own connector and is a direct share; every higher level is an override.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commission_payable_split_kind_level') THEN
    ALTER TABLE commission_payable ADD CONSTRAINT commission_payable_split_kind_level
      CHECK ((split_level = 0 AND split_kind = 'DIRECT') OR (split_level > 0 AND split_kind = 'OVERRIDE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commission_payable_share_rate_bounds') THEN
    ALTER TABLE commission_payable ADD CONSTRAINT commission_payable_share_rate_bounds
      CHECK (share_rate >= 0 AND share_rate <= 1) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS commission_payable_calculation_idx
  ON commission_payable (tenant_id, calculation_id);

-- 4. Never more than 100% of the calculation ------------------------------------------------------------------------------
-- Locks the calculation row first, so two payables inserted at the same moment for one calculation cannot both pass. A
-- REVERSED payable no longer counts. Rates are compared as numerics, so 0.600000 + 0.100000 + 0.300000 is exactly 1.

CREATE OR REPLACE FUNCTION commission_payable_share_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_total numeric;
BEGIN
  IF NEW.state = 'REVERSED' THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM commission_calculation
   WHERE tenant_id = NEW.tenant_id AND id = NEW.calculation_id
   FOR UPDATE;
  SELECT coalesce(sum(share_rate), 0) INTO v_total FROM commission_payable
   WHERE tenant_id = NEW.tenant_id AND calculation_id = NEW.calculation_id
     AND state <> 'REVERSED' AND id <> NEW.id;
  IF v_total + NEW.share_rate > 1 THEN
    RAISE EXCEPTION 'payables of calculation % would exceed 100%% of the commission', NEW.calculation_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'commission_payable_share_guard_trg' AND tgrelid = 'app.commission_payable'::regclass) THEN
    CREATE TRIGGER commission_payable_share_guard_trg
      BEFORE INSERT OR UPDATE OF share_rate, state, calculation_id ON commission_payable
      FOR EACH ROW EXECUTE FUNCTION commission_payable_share_guard();
  END IF;
END $$;

-- connector and commission_payable already grant SELECT, INSERT, UPDATE to dsa_app; new columns inherit the table grant.
