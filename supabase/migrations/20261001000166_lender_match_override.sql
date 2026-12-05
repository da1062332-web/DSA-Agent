-- Migration 0166 (owner: Vaibhav, TC-WF3-014, 2026-12-05). A manager can override a lender match result that says NOT_ELIGIBLE, with a
-- reason. The override is a separate record: the rule result stays as it was computed, so the run stays the record of what the
-- rules said. Append-only, like the match runs and results it refers to. One override per result per run.
-- Permission: the API uses the existing eligibility.override, which the approver roles already hold (migration 0055), so no grant
-- changes here. Additive: a new table, its trigger and its tenant policy. Verify: tools/sql/0166/verify.sql.

CREATE TABLE IF NOT EXISTS lender_match_override (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES tenant(id),
  run_id          text NOT NULL,
  policy_id       text NOT NULL,
  reason          text NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 500),
  overridden_by   text NOT NULL,
  overridden_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, run_id, policy_id),
  FOREIGN KEY (tenant_id, run_id)    REFERENCES lender_match_run (tenant_id, id),
  FOREIGN KEY (tenant_id, policy_id) REFERENCES lender_policy (tenant_id, id)
);

DROP TRIGGER IF EXISTS lender_match_override_append_only ON lender_match_override;
CREATE TRIGGER lender_match_override_append_only
  BEFORE UPDATE OR DELETE ON lender_match_override
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lender_match_override' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.lender_match_override');
  END IF;
END $$;

GRANT SELECT, INSERT ON lender_match_override TO dsa_app;   -- history is never rewritten
