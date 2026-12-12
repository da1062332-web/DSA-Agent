-- Owner decision 2026-12-12: a firm's administrator (the Owner) may activate a lender credit policy they drafted. Everyone else
-- still may not approve their own (SOD-01). The CHECK of migration 0120 cannot tell the two apart, so a trigger replaces it.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'app.lender_policy'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%approved_by%editors%'
  LOOP
    EXECUTE format('ALTER TABLE app.lender_policy DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION app.lender_policy_sod_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = app, pg_temp AS $$
BEGIN
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by = ANY (NEW.editors) AND NOT EXISTS (
    SELECT 1
      FROM app.user_role_assignment a
      JOIN app.role_permission p ON p.tenant_id = a.tenant_id AND p.role_id = a.role_id
     WHERE a.tenant_id = NEW.tenant_id AND a.user_id = NEW.approved_by AND a.effective_range @> now()
       AND a.scope_type = 'TENANT' AND p.permission_code = 'user.manage'
  ) THEN
    RAISE EXCEPTION 'check failed: only the firm''s administrator may approve a lender policy they edited (SOD-01)'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS lender_policy_sod_guard ON app.lender_policy;
CREATE TRIGGER lender_policy_sod_guard
  BEFORE INSERT OR UPDATE OF approved_by, editors ON app.lender_policy
  FOR EACH ROW EXECUTE FUNCTION app.lender_policy_sod_guard();
