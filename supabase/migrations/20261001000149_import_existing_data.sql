-- Migration 0149 (owner: Devyani range, feature F-02): import of a DSA's existing data.
-- Why: a DSA that moves to this CRM brings years of partners, files, lender cases and money owed to partners, and today only leads,
-- customers and a bank's status sheet can be imported. Four new targets bring the rest over through the modules that own them:
--
--   import_batch.target_entity  widened with CONNECTOR, APPLICATION, LENDER_CASE and OPENING_PAYABLE. The CHECK is replaced by a
--                               strict superset, found by what it constrains (0033 declared it inline and 0140 replaced it), so every
--                               row legal before stays legal.
--   import_record_link          one row per record a migration batch created: which batch, which entity, which record, the DSA's own
--                               key for it (partner code, file number, lender reference) and the record's lock_version just after it
--                               was written. The link is what marks a record migrated, what makes the same file imported twice
--                               change nothing (the key is unique per tenant and entity), what later files resolve their references
--                               through, and what undo compares to tell an untouched record from one somebody has changed since.
--   undo_import_record()        removes one linked record if, and only if, nobody changed it since (its lock_version still equals
--                               the one recorded) and nothing else refers to it (a foreign key violation keeps it). SECURITY DEFINER,
--                               because dsa_app holds no DELETE on these tables and is not given one: the function is the only way
--                               an imported record can be removed, and it removes nothing a batch did not create.
--   append-only history         application_party, application_status_history and lender_case_status_history are append-only.
--                               Their guard is replaced by one that still refuses every UPDATE and every DELETE, except a DELETE
--                               made by undo_import_record for the record it is removing (a transaction-local setting names it).
--                               dsa_app has no DELETE grant on any of the three, so the exception is reachable only through the
--                               function.
--   import.undo                 a new permission, granted to ROLE-ORG-OWNER only: undo is the DSA owner's decision.
--
-- No existing row is changed. Re-runnable: every statement is guarded.

SET search_path = app, extensions, public;

-- 1. import_batch.target_entity ---------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  con_name text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    WHERE ns.nspname = 'app' AND rel.relname = 'import_batch' AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%OPENING_PAYABLE%'
  ) THEN
    RETURN;  -- already widened
  END IF;

  FOR con_name IN
    SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = rel.relnamespace
     WHERE ns.nspname = 'app' AND rel.relname = 'import_batch' AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) LIKE '%target_entity%'
  LOOP
    EXECUTE format('ALTER TABLE app.import_batch DROP CONSTRAINT %I', con_name);
  END LOOP;

  ALTER TABLE app.import_batch
    ADD CONSTRAINT import_batch_target_entity_check
    CHECK (target_entity IN ('LEAD', 'CUSTOMER', 'LENDER_CASE_STATUS', 'CONNECTOR', 'APPLICATION', 'LENDER_CASE', 'OPENING_PAYABLE'));
END $$;

-- 2. import_record_link ----------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app.import_record_link (
  id                   text PRIMARY KEY CHECK (id ~ '^irl_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id            text NOT NULL REFERENCES app.tenant(id),
  batch_id             text NOT NULL,
  entity               text NOT NULL CHECK (entity IN ('CONNECTOR', 'APPLICATION', 'LENDER_CASE', 'OPENING_PAYABLE')),
  record_id            text NOT NULL,
  -- The DSA's own key for the record. Unique per tenant and entity, so a second import of the same file finds it and skips the row.
  source_key           text NOT NULL CHECK (char_length(source_key) BETWEEN 1 AND 200),
  -- The record's lock_version right after the import wrote it. Every update bumps it (touch_row), so a different value means changed.
  record_lock_version  integer NOT NULL CHECK (record_lock_version >= 0),
  created_at           timestamptz NOT NULL DEFAULT now(),
  created_by           text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, entity, source_key),
  UNIQUE (tenant_id, entity, record_id),
  -- import_batch has no (tenant_id, id) key (0033); RLS on both tables keeps a link inside its batch's tenant.
  FOREIGN KEY (batch_id) REFERENCES app.import_batch (id)
);
CREATE INDEX IF NOT EXISTS import_record_link_batch_idx ON app.import_record_link (tenant_id, batch_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'import_record_link' AND policyname = 'tenant_isolation'
  ) THEN
    CALL app.enable_tenant_rls('app.import_record_link');
  END IF;
END $$;

-- Read and written by the import service. No UPDATE (a link never changes) and no DELETE: undo_import_record removes a link together
-- with its record.
GRANT SELECT, INSERT ON app.import_record_link TO dsa_app;

-- 3. The append-only guard that lets undo remove what an import wrote ----------------------------------------------------------------
-- TG_ARGV[0] is the column holding the parent record's id. The setting is transaction-local and set only by undo_import_record.
CREATE OR REPLACE FUNCTION app.forbid_mutation_except_import_undo() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  undoing text := nullif(current_setting('app.import_undo_record', true), '');
BEGIN
  IF TG_OP = 'DELETE' AND undoing IS NOT NULL AND (to_jsonb(OLD) ->> TG_ARGV[0]) = undoing THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'table % is append-only (% rejected)', TG_TABLE_NAME, TG_OP USING ERRCODE = '42501';
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'application_party_append_only_import' AND NOT tgisinternal) THEN
    DROP TRIGGER IF EXISTS application_party_append_only ON app.application_party;
    CREATE TRIGGER application_party_append_only_import BEFORE UPDATE OR DELETE ON app.application_party
      FOR EACH ROW EXECUTE FUNCTION app.forbid_mutation_except_import_undo('application_id');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'application_status_history_append_only_import' AND NOT tgisinternal) THEN
    DROP TRIGGER IF EXISTS application_status_history_append_only ON app.application_status_history;
    CREATE TRIGGER application_status_history_append_only_import BEFORE UPDATE OR DELETE ON app.application_status_history
      FOR EACH ROW EXECUTE FUNCTION app.forbid_mutation_except_import_undo('application_id');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lender_case_status_history_append_only_import' AND NOT tgisinternal) THEN
    DROP TRIGGER IF EXISTS lender_case_status_history_append_only ON app.lender_case_status_history;
    CREATE TRIGGER lender_case_status_history_append_only_import BEFORE UPDATE OR DELETE ON app.lender_case_status_history
      FOR EACH ROW EXECUTE FUNCTION app.forbid_mutation_except_import_undo('lender_case_id');
  END IF;
END $$;

-- 4. undo_import_record ----------------------------------------------------------------------------------------------------------------
-- Returns DELETED, CHANGED (its lock_version moved), IN_USE (another row refers to it) or GONE. Refuses outright when there is no
-- tenant in the transaction, when the record is not linked to that batch, or when the batch is not a COMPLETED one committed in the
-- last 24 hours. Everything it reads and deletes is filtered by the caller's tenant, so it cannot reach another tenant's rows.
CREATE OR REPLACE FUNCTION app.undo_import_record(p_batch_id text, p_entity text, p_record_id text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
DECLARE
  v_tenant text := app.app_tenant();
  v_link   app.import_record_link%ROWTYPE;
  v_lv     integer;
  v_result text;
  v_col    text;
  v_own    text[];
  v_used   boolean := false;
  v_tbl    record;
BEGIN
  IF v_tenant IS NULL OR v_tenant = 'SYSTEM' THEN
    RAISE EXCEPTION 'undo_import_record needs a tenant transaction' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_link FROM app.import_record_link
   WHERE tenant_id = v_tenant AND batch_id = p_batch_id AND entity = p_entity AND record_id = p_record_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'record % is not linked to import batch %', p_record_id, p_batch_id USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM app.import_batch
   WHERE tenant_id = v_tenant AND id = p_batch_id AND status = 'COMPLETED'
     AND committed_at > now() - interval '24 hours';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'import batch % can no longer be undone', p_batch_id USING ERRCODE = '42501';
  END IF;

  IF p_entity = 'CONNECTOR' THEN
    SELECT lock_version INTO v_lv FROM app.connector WHERE tenant_id = v_tenant AND id = p_record_id FOR UPDATE;
  ELSIF p_entity = 'APPLICATION' THEN
    SELECT lock_version INTO v_lv FROM app.loan_application WHERE tenant_id = v_tenant AND id = p_record_id FOR UPDATE;
  ELSIF p_entity = 'LENDER_CASE' THEN
    SELECT lock_version INTO v_lv FROM app.lender_case WHERE tenant_id = v_tenant AND id = p_record_id FOR UPDATE;
  ELSIF p_entity = 'OPENING_PAYABLE' THEN
    SELECT lock_version INTO v_lv FROM app.commission_payable WHERE tenant_id = v_tenant AND id = p_record_id FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'unknown import entity %', p_entity USING ERRCODE = '22023';
  END IF;

  IF NOT FOUND THEN
    v_result := 'GONE';
  ELSIF v_lv <> v_link.record_lock_version THEN
    v_result := 'CHANGED';
  ELSE
    -- Many references in this schema carry no foreign key (commission_payable.connector_id, commission_calculation.application_id,
    -- lender_case_id columns of later modules), so a foreign key violation alone would let undo orphan them. Every app table with a
    -- column named for this entity (connector_id, application_id, lender_case_id, payable_id, or any *_<that>) and a tenant_id is
    -- asked whether it still points here; only the rows this record owns and removes with it are left out.
    v_col := CASE p_entity WHEN 'CONNECTOR' THEN 'connector_id' WHEN 'APPLICATION' THEN 'application_id'
                           WHEN 'LENDER_CASE' THEN 'lender_case_id' ELSE 'payable_id' END;
    v_own := CASE p_entity WHEN 'APPLICATION' THEN ARRAY['application_party', 'application_status_history']
                           WHEN 'LENDER_CASE' THEN ARRAY['lender_case_status_history']
                           ELSE ARRAY[]::text[] END;
    FOR v_tbl IN
      SELECT c.table_name, c.column_name
        FROM information_schema.columns c
        JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = 'app' AND t.table_type = 'BASE TABLE'
         AND (c.column_name = v_col OR c.column_name LIKE '%\_' || v_col)
         AND c.table_name <> ALL (v_own || ARRAY['import_record_link'])
         AND EXISTS (SELECT 1 FROM information_schema.columns k
                      WHERE k.table_schema = 'app' AND k.table_name = c.table_name AND k.column_name = 'tenant_id')
    LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM app.%I WHERE tenant_id = $1 AND %I = $2)', v_tbl.table_name, v_tbl.column_name)
         INTO v_used USING v_tenant, p_record_id;
      EXIT WHEN v_used;
    END LOOP;
  END IF;

  IF v_result IS NOT NULL THEN
    NULL;  -- GONE or CHANGED, decided above
  ELSIF v_used THEN
    v_result := 'IN_USE';
  ELSE
    BEGIN
      PERFORM set_config('app.import_undo_record', p_record_id, true);
      IF p_entity = 'CONNECTOR' THEN
        DELETE FROM app.connector WHERE tenant_id = v_tenant AND id = p_record_id;
      ELSIF p_entity = 'APPLICATION' THEN
        DELETE FROM app.application_status_history WHERE tenant_id = v_tenant AND application_id = p_record_id;
        DELETE FROM app.application_party WHERE tenant_id = v_tenant AND application_id = p_record_id;
        DELETE FROM app.loan_application WHERE tenant_id = v_tenant AND id = p_record_id;
      ELSIF p_entity = 'LENDER_CASE' THEN
        DELETE FROM app.lender_case_status_history WHERE tenant_id = v_tenant AND lender_case_id = p_record_id;
        DELETE FROM app.lender_case WHERE tenant_id = v_tenant AND id = p_record_id;
      ELSE
        -- The opening balance's own calculation goes with it; it was created for this payable alone.
        WITH gone AS (
          DELETE FROM app.commission_payable WHERE tenant_id = v_tenant AND id = p_record_id RETURNING calculation_id
        )
        DELETE FROM app.commission_calculation c USING gone WHERE c.tenant_id = v_tenant
           AND c.id = gone.calculation_id AND c.inputs_hash = 'OPENING_BALANCE';
      END IF;
      PERFORM set_config('app.import_undo_record', '', true);
      v_result := 'DELETED';
    EXCEPTION WHEN foreign_key_violation THEN
      -- The subtransaction rolled back every delete above, and the setting with it.
      v_result := 'IN_USE';
    END;
  END IF;

  IF v_result IN ('DELETED', 'GONE') THEN
    DELETE FROM app.import_record_link WHERE tenant_id = v_tenant AND id = v_link.id;
  END IF;
  RETURN v_result;
END
$$;

REVOKE ALL ON FUNCTION app.undo_import_record(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.undo_import_record(text, text, text) TO dsa_app;

-- 5. import.undo --------------------------------------------------------------------------------------------------------------------------
INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('import.undo', 'Undo an import of existing data within 24 hours (records nobody has changed since)', 'M-149')
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, 'import.undo'
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
 WHERE r.code = 'ROLE-ORG-OWNER'
ON CONFLICT DO NOTHING;
