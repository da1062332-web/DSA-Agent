-- Migration 0171: field visit planning (task F-06). Owner: Bhushan (number taken 2026-12-08, the next after 0170; the 0119 the task
-- page names is already used).
-- Why: a field RM plans the day's visits to leads and loan applications, marks each one visited (a VISIT activity) or missed, and a
-- manager compares planned with done. Nothing stored the plan: activity.kind already allows VISIT, attendance_record has the day's
-- check-in, but "what was meant to happen today" was nowhere.
--
-- A visit's subject is a LEAD or a LOAN_APPLICATION: a follow-up task for a missed visit can only be linked to those (migration 0030).
-- Location is personal data, so, as in migration 0142, a coordinate may only exist next to the moment its owner agreed to give it
-- (a CHECK, not a convention), and the pair latitude/longitude is stored whole or not at all.
--
-- New table only: RLS, FORCE RLS, the tenant policy and the GRANT to dsa_app are all here. No existing table or row is changed.
-- Re-runnable: every statement is guarded.

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS visit_plan (
  id                   text PRIMARY KEY CHECK (id ~ '^vpl_[A-Za-z0-9_-]+$'),
  tenant_id            text NOT NULL REFERENCES tenant(id),
  owner_user_id        text NOT NULL,
  -- The subject's branch when the visit was planned, kept so the follow-up task can be linked without reading the lead or application.
  branch_id            text NOT NULL,
  visit_date           date NOT NULL,
  subject_type         text NOT NULL CHECK (subject_type IN ('LEAD', 'LOAN_APPLICATION')),
  subject_id           text NOT NULL,
  planned_slot         smallint NOT NULL CHECK (planned_slot BETWEEN 1 AND 50),
  status               text NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED', 'DONE', 'MISSED', 'CANCELLED')),
  activity_id          text,
  visited_at           timestamptz,
  miss_reason          text CHECK (miss_reason IS NULL OR char_length(miss_reason) BETWEEN 3 AND 200),
  latitude             numeric(9,6),
  longitude            numeric(9,6),
  accuracy_m           numeric(7,2),
  location_consent_at  timestamptz,
  lock_version         integer NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now(),
  created_by           text NOT NULL,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  updated_by           text NOT NULL,
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES app_user (tenant_id, id),
  -- A DONE visit names the activity that records it; no other status does.
  CONSTRAINT visit_plan_done_activity_check CHECK ((status = 'DONE') = (activity_id IS NOT NULL)),
  CONSTRAINT visit_plan_done_time_check CHECK ((status = 'DONE') = (visited_at IS NOT NULL)),
  -- A MISSED visit says why.
  CONSTRAINT visit_plan_missed_reason_check CHECK ((status = 'MISSED') = (miss_reason IS NOT NULL)),
  -- Half a coordinate is a wrong one.
  CONSTRAINT visit_plan_location_pair_check CHECK ((latitude IS NULL) = (longitude IS NULL)),
  -- No coordinate without the moment its owner agreed to give it, and only on a DONE visit.
  CONSTRAINT visit_plan_location_consent_check CHECK (latitude IS NULL OR (location_consent_at IS NOT NULL AND status = 'DONE')),
  CONSTRAINT visit_plan_location_range_check CHECK (
    (latitude IS NULL OR latitude BETWEEN -90 AND 90) AND (longitude IS NULL OR longitude BETWEEN -180 AND 180)
  ),
  CONSTRAINT visit_plan_accuracy_check CHECK (accuracy_m IS NULL OR (accuracy_m > 0 AND latitude IS NOT NULL))
);

-- One live plan per person, day and record: planning the same visit twice is a mistake, a cancelled or missed one can be planned again.
CREATE UNIQUE INDEX IF NOT EXISTS visit_plan_live_subject_uq
  ON visit_plan (tenant_id, owner_user_id, visit_date, subject_type, subject_id)
  WHERE status IN ('PLANNED', 'DONE');
-- The RM's day, in order; and the manager's day across people.
CREATE INDEX IF NOT EXISTS visit_plan_owner_day_idx ON visit_plan (tenant_id, owner_user_id, visit_date, planned_slot);
CREATE INDEX IF NOT EXISTS visit_plan_day_idx ON visit_plan (tenant_id, visit_date, status);

ALTER TABLE visit_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_plan FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'visit_plan' AND policyname = 'visit_plan_tenant_isolation'
  ) THEN
    CREATE POLICY visit_plan_tenant_isolation ON visit_plan
      FOR ALL
      USING (tenant_id = app_tenant())
      WITH CHECK (tenant_id = app_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON visit_plan TO dsa_app;
