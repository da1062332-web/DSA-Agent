-- Migration 0155 (owner: Bhushan, second block 0155-0159): automatic credit review of a loan file.
-- Why: marking a file ready for submission (T-APP-04) needed a person with application.review. With the tenant setting on, the system
-- verifies the file (a background job runs written-down checks: at credit review, not on hold, every mandatory document accepted, the
-- borrower's income on record, the property for a secured loan, at least one lender eligible for the current request) and marks it
-- ready only when every check passes; otherwise the file stays for a reviewer, with the failed checks recorded.
--
--   feature_flag 'application.auto_credit_review'  TENANT scope, off by default; a tenant switches it on with a tenant_feature_flag row.
--   application_auto_review                        one row per run: QUEUED, RUNNING, then APPROVED (marked ready), HELD (a check
--                                                  failed; the file stays) or FAILED (the job could not finish). The checks are kept
--                                                  as recorded (code, label, PASS or FAIL, a short detail; never a personal figure).
--
-- RLS (app_tenant()), dsa_app SELECT, INSERT, UPDATE only. Changes no existing row. Idempotent. Not applied to hosted.

SET search_path = app, extensions, public;

INSERT INTO feature_flag (key, scope, value, owner, remove_by, description, updated_by)
VALUES ('application.auto_credit_review', 'TENANT', false, 'Bhushan', NULL,
        'MOD-APP: the system marks a file ready for submission when every automatic credit review check passes; otherwise a reviewer does.',
        'SYSTEM:migration')
ON CONFLICT (key, scope) DO NOTHING;

CREATE TABLE IF NOT EXISTS application_auto_review (
  id              text PRIMARY KEY CHECK (id ~ '^arv_[A-Za-z0-9]+$'),
  tenant_id       text NOT NULL REFERENCES tenant(id),
  application_id  text NOT NULL,
  status          text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','APPROVED','HELD','FAILED')),
  checks          jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checks) = 'array'),
  failure_reason  text CHECK (failure_reason IS NULL OR char_length(failure_reason) <= 300),
  requested_by    text NOT NULL,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id),
  CONSTRAINT application_auto_review_finished_check
    CHECK ((status IN ('APPROVED','HELD','FAILED')) = (finished_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS application_auto_review_app_idx
  ON application_auto_review (tenant_id, application_id, requested_at DESC);
-- At most one run in progress per file.
CREATE UNIQUE INDEX IF NOT EXISTS application_auto_review_one_open
  ON application_auto_review (tenant_id, application_id) WHERE status IN ('QUEUED','RUNNING');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'application_auto_review'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('application_auto_review');
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON application_auto_review TO dsa_app;
