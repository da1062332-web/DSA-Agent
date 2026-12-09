-- Migration 0180 (owner: Devyani, finance lane; task F-04 staff incentives, built by Bhushan at the owner's request). The plan named a
-- second block 0150 to 0154 that was never recorded in MANIFEST.md; 0180 is the next free number on 2026-12-08, as for 0177 to 0179.
--
-- Most DSAs pay field RMs and telecallers a monthly variable share against their targets, worked out in Excel. Targets per user and month
-- exist (M-028, approved by a second person); this adds what is paid on them:
--
--   staff_incentive_plan   one plan per role and metric (DISBURSEMENT_AMOUNT, SANCTION_COUNT or LEAD_COUNT) for a range of months:
--                          slabs of achievement (at least N per cent of the user's APPROVED monthly target), each paying a fixed amount
--                          or, for the disbursement metric only, a rate in basis points of the amount disbursed; an optional cap per
--                          person and month. ACTIVE or RETIRED; the API refuses two ACTIVE plans for one role and metric whose months
--                          overlap.
--   staff_incentive_run    one per tenant and month that is not CANCELLED: DRAFT when prepared, APPROVED by a second person (the CHECK
--                          keeps the approver apart from the preparer, SOD-04), or CANCELLED with a reason. A draft is never recalculated:
--                          it is cancelled and prepared again, so no line is ever deleted.
--   staff_incentive_line   one per run, plan and user: the target and actual as they were, the achievement, the slab applied (a copy, so
--                          a later plan edit changes no history), the calculated amount, a manual adjustment with its reason, and the final
--                          amount. final = calculated + adjustment is a CHECK. The user's display name is kept for the payroll file.
--
-- Permissions: incentive.read (owner, finance executive, branch manager: lines in the reader's scope), incentive.manage (owner, finance
-- executive: plans, prepare, adjust, cancel), incentive.approve (owner only). RLS on the tenant; dsa_app SELECT, INSERT, UPDATE, no DELETE.
-- Additive and idempotent. Verify: tools/sql/0180/verify.sql. Rollback: tools/sql/0180/rollback.sql (refuses while any run exists).

SET search_path = app, extensions, public;

-- The slab list: 1 to 10 slabs in rising order of achievement; each pays a fixed amount or (disbursement only) a rate. The API checks
-- the same rules (IncentiveSlabsSchema).
CREATE OR REPLACE FUNCTION staff_incentive_slabs_ok(slabs jsonb, metric text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  s      jsonb;
  prev   numeric := 0;
  pct    numeric;
  fixed  boolean;
  rated  boolean;
BEGIN
  IF jsonb_typeof(slabs) <> 'array' OR jsonb_array_length(slabs) NOT BETWEEN 1 AND 10 THEN
    RETURN false;
  END IF;
  FOR s IN SELECT value FROM jsonb_array_elements(slabs) LOOP
    IF jsonb_typeof(s) <> 'object' OR jsonb_typeof(s -> 'minAchievementPct') <> 'number' THEN
      RETURN false;
    END IF;
    pct := (s ->> 'minAchievementPct')::numeric;
    IF pct <> trunc(pct) OR pct NOT BETWEEN 1 AND 1000 OR pct <= prev THEN
      RETURN false;
    END IF;
    prev := pct;
    fixed := s ? 'fixedAmount';
    rated := s ? 'rateBps';
    IF fixed = rated THEN
      RETURN false;
    END IF;
    IF fixed AND (jsonb_typeof(s -> 'fixedAmount') <> 'string' OR (s ->> 'fixedAmount') !~ '^[0-9]{1,12}\.[0-9]{2}$') THEN
      RETURN false;
    END IF;
    IF rated AND (metric <> 'DISBURSEMENT_AMOUNT' OR jsonb_typeof(s -> 'rateBps') <> 'number'
                  OR (s ->> 'rateBps')::numeric <> trunc((s ->> 'rateBps')::numeric)
                  OR (s ->> 'rateBps')::numeric NOT BETWEEN 1 AND 10000) THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE TABLE IF NOT EXISTS staff_incentive_plan (                -- F-04
  id               text PRIMARY KEY CHECK (id ~ '^sip_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id        text NOT NULL REFERENCES tenant(id),
  name             text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  role_code        text NOT NULL CHECK (role_code ~ '^ROLE-[A-Z][A-Z-]{1,40}$'),
  metric_code      text NOT NULL CHECK (metric_code IN ('DISBURSEMENT_AMOUNT', 'SANCTION_COUNT', 'LEAD_COUNT')),
  slabs            jsonb NOT NULL,
  cap_amount       numeric(15,2) CHECK (cap_amount IS NULL OR cap_amount > 0),
  -- Months as YYYY-MM; the plan applies from effective_from to effective_to (or for ever when null), both included.
  effective_from   text NOT NULL CHECK (effective_from ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  effective_to     text CHECK (effective_to IS NULL OR effective_to ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RETIRED')),
  lock_version     integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT staff_incentive_plan_months_check CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_incentive_plan_slabs_check'
                   AND conrelid = to_regclass('app.staff_incentive_plan')) THEN
    ALTER TABLE staff_incentive_plan ADD CONSTRAINT staff_incentive_plan_slabs_check
      CHECK (staff_incentive_slabs_ok(slabs, metric_code));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS staff_incentive_plan_role_idx ON staff_incentive_plan (tenant_id, role_code, metric_code, status);

CREATE TABLE IF NOT EXISTS staff_incentive_run (                 -- F-04
  id               text PRIMARY KEY CHECK (id ~ '^sir_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id        text NOT NULL REFERENCES tenant(id),
  period           text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status           text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED', 'CANCELLED')),
  line_count       integer NOT NULL DEFAULT 0 CHECK (line_count >= 0),
  total_amount     numeric(15,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  prepared_by      text NOT NULL,
  prepared_at      timestamptz NOT NULL,
  approved_by      text,
  approved_at      timestamptz,
  cancelled_by     text,
  cancelled_at     timestamptz,
  cancel_reason    text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) BETWEEN 3 AND 300),
  exported_at      timestamptz,
  lock_version     integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  -- SOD-04: whoever prepared the month cannot approve it.
  CONSTRAINT staff_incentive_run_sod_check CHECK (approved_by IS NULL OR approved_by <> prepared_by),
  CONSTRAINT staff_incentive_run_approved_check CHECK ((status = 'APPROVED') = (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CONSTRAINT staff_incentive_run_cancelled_check CHECK (
    (status = 'CANCELLED') = (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL)),
  CONSTRAINT staff_incentive_run_exported_check CHECK (exported_at IS NULL OR status = 'APPROVED')
);
-- One live run per month: a cancelled run stays as history and the month can be prepared again.
CREATE UNIQUE INDEX IF NOT EXISTS staff_incentive_run_period_uq ON staff_incentive_run (tenant_id, period) WHERE status <> 'CANCELLED';
CREATE INDEX IF NOT EXISTS staff_incentive_run_list_idx ON staff_incentive_run (tenant_id, period DESC, id DESC);

CREATE TABLE IF NOT EXISTS staff_incentive_line (                -- F-04
  id                 text PRIMARY KEY CHECK (id ~ '^sil_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text NOT NULL REFERENCES tenant(id),
  run_id             text NOT NULL,
  plan_id            text NOT NULL,
  user_id            text NOT NULL,
  user_display_name  text NOT NULL CHECK (char_length(user_display_name) BETWEEN 1 AND 200),
  branch_id          text,
  metric_code        text NOT NULL CHECK (metric_code IN ('DISBURSEMENT_AMOUNT', 'SANCTION_COUNT', 'LEAD_COUNT')),
  target_value       numeric(15,2) CHECK (target_value IS NULL OR target_value >= 0),
  actual_value       numeric(15,2) NOT NULL CHECK (actual_value >= 0),
  achievement_bps    integer CHECK (achievement_bps IS NULL OR achievement_bps >= 0),
  slab               jsonb,
  outcome            text NOT NULL CHECK (outcome IN ('EARNED', 'CAPPED', 'BELOW_SLAB', 'NO_TARGET')),
  calculated_amount  numeric(15,2) NOT NULL CHECK (calculated_amount >= 0),
  adjustment_amount  numeric(15,2) NOT NULL DEFAULT 0,
  adjustment_reason  text CHECK (adjustment_reason IS NULL OR char_length(adjustment_reason) BETWEEN 3 AND 300),
  final_amount       numeric(15,2) NOT NULL CHECK (final_amount >= 0),
  lock_version       integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, run_id, plan_id, user_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES staff_incentive_run (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES staff_incentive_plan (tenant_id, id),
  CONSTRAINT staff_incentive_line_adds_up CHECK (final_amount = calculated_amount + adjustment_amount),
  CONSTRAINT staff_incentive_line_adjustment_check CHECK (adjustment_amount = 0 OR adjustment_reason IS NOT NULL),
  -- A slab is copied exactly when one was reached; without a target there is no achievement.
  CONSTRAINT staff_incentive_line_slab_check CHECK ((outcome IN ('EARNED', 'CAPPED')) = (slab IS NOT NULL)),
  CONSTRAINT staff_incentive_line_target_check CHECK ((outcome = 'NO_TARGET') = (achievement_bps IS NULL))
);
CREATE INDEX IF NOT EXISTS staff_incentive_line_run_idx ON staff_incentive_line (tenant_id, run_id, user_display_name, id);
CREATE INDEX IF NOT EXISTS staff_incentive_line_user_idx ON staff_incentive_line (tenant_id, user_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'staff_incentive_plan' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.staff_incentive_plan');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'staff_incentive_run' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.staff_incentive_run');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'staff_incentive_line' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.staff_incentive_line');
  END IF;
END $$;
DROP TRIGGER IF EXISTS staff_incentive_plan_touch ON staff_incentive_plan;
CREATE TRIGGER staff_incentive_plan_touch BEFORE UPDATE ON staff_incentive_plan FOR EACH ROW EXECUTE FUNCTION touch_row();
DROP TRIGGER IF EXISTS staff_incentive_run_touch ON staff_incentive_run;
CREATE TRIGGER staff_incentive_run_touch BEFORE UPDATE ON staff_incentive_run FOR EACH ROW EXECUTE FUNCTION touch_row();
DROP TRIGGER IF EXISTS staff_incentive_line_touch ON staff_incentive_line;
CREATE TRIGGER staff_incentive_line_touch BEFORE UPDATE ON staff_incentive_line FOR EACH ROW EXECUTE FUNCTION touch_row();

-- No DELETE: a plan is RETIRED, a run is CANCELLED, and a line stays with its run.
GRANT SELECT, INSERT, UPDATE ON staff_incentive_plan, staff_incentive_run, staff_incentive_line TO dsa_app;

-- ---- permissions ----------------------------------------------------------------------------------------------------------------------

INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('incentive.read', 'View staff incentive plans and the monthly incentive runs in scope', 'M-180'),
  ('incentive.manage', 'Set up staff incentive plans, prepare a month''s run, adjust a line or cancel a draft', 'M-180'),
  ('incentive.approve', 'Approve a month''s staff incentive run prepared by someone else', 'M-180')
ON CONFLICT DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, w.permission_code
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN (VALUES
    ('ROLE-ORG-OWNER', 'incentive.read'),
    ('ROLE-ORG-OWNER', 'incentive.manage'),
    ('ROLE-ORG-OWNER', 'incentive.approve'),
    ('ROLE-FINANCE-EXEC', 'incentive.read'),
    ('ROLE-FINANCE-EXEC', 'incentive.manage'),
    ('ROLE-BRANCH-MGR', 'incentive.read')
  ) AS w(role_code, permission_code) ON w.role_code = r.code
ON CONFLICT DO NOTHING;
