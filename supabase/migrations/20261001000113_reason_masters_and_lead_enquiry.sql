-- Migration 0113 (owner: Bhushan, task P4-01 of the multi-lender plan): enquiry stage and reason masters.
-- Why: a lost lead was recorded with a fixed five-value reason or a typed note ("customer declined"), so the owner could not count
-- lost leads by real reason. Each tenant now keeps its own lists of reasons, picked from a dropdown, and a lead records its enquiry
-- outcome (interested, not interested, follow up) with the reason, and every change in a follow-up thread.
--
-- Checked first (2026-12-02): picklist_value (M-082) cannot carry these lists. It has no sort order and no lock_version (so no
-- If-Match), dsa_app may update only its label and active flag, and no endpoint edits it. A dedicated table is used instead.
--
--   reason_master            one tenant's reasons: type NOT_INTERESTED, DISQUALIFIED, GO_NOT_CONVERTED (qualified, not converted)
--                            or LENDER_REJECT; code (fixed once created), label, active (a retired reason stays readable and on
--                            old leads, but cannot be picked again), sort order, lock_version. Never deleted.
--   lead.enquiry_outcome     INTERESTED, NOT_INTERESTED or FOLLOW_UP; NULL until recorded. NOT_INTERESTED needs a reason.
--   lead.reason_id           the reason picked for NOT_INTERESTED or for a disqualification (same-tenant foreign key).
--   lead_enquiry_history     the follow-up thread: one append-only row per recorded outcome or disqualification, with the reason,
--                            the next follow-up time and a short note (S3-guarded by the API). Feeds the lost-lead report (P4-05).
--
-- Seeds the default lists (DEFAULT_REASON_MASTERS in @dsa/contracts) for every customer tenant; the platform realm gets none. A
-- tenant created later gets them from the API the first time its lists are read. lead.disqualification_reason (fixed since 0003)
-- is kept: the API fills it from the reason (coarseDisqualificationReason), so its CHECK and older reports keep working.
-- RLS (app_tenant()) on both tables; dsa_app SELECT, INSERT, UPDATE on reason_master, SELECT and INSERT on lead_enquiry_history,
-- no DELETE. No existing row is rewritten, no grant on an existing table changes. Idempotent.

SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS reason_master (
  id            text PRIMARY KEY CHECK (id ~ '^rsn_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id     text NOT NULL REFERENCES tenant(id),
  reason_type   text NOT NULL CHECK (reason_type IN ('NOT_INTERESTED','DISQUALIFIED','GO_NOT_CONVERTED','LENDER_REJECT')),
  code          text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_]{1,39}$'),
  label         text NOT NULL CHECK (char_length(label) BETWEEN 2 AND 120),
  active        boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 9999),
  lock_version  integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT reason_master_code_unique UNIQUE (tenant_id, reason_type, code)
);
CREATE INDEX IF NOT EXISTS reason_master_list_idx ON reason_master (tenant_id, reason_type, active, sort_order);
DROP TRIGGER IF EXISTS reason_master_touch ON reason_master;
CREATE TRIGGER reason_master_touch BEFORE UPDATE ON reason_master FOR EACH ROW EXECUTE FUNCTION touch_row();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'reason_master'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('reason_master');
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON reason_master TO dsa_app;

ALTER TABLE lead ADD COLUMN IF NOT EXISTS enquiry_outcome text;
ALTER TABLE lead ADD COLUMN IF NOT EXISTS reason_id text;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_enquiry_outcome_check;
ALTER TABLE lead ADD CONSTRAINT lead_enquiry_outcome_check
  CHECK (enquiry_outcome IS NULL OR enquiry_outcome IN ('INTERESTED','NOT_INTERESTED','FOLLOW_UP'));
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_not_interested_reason_check;
ALTER TABLE lead ADD CONSTRAINT lead_not_interested_reason_check
  CHECK (enquiry_outcome IS DISTINCT FROM 'NOT_INTERESTED' OR reason_id IS NOT NULL);
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_reason_fk;
ALTER TABLE lead ADD CONSTRAINT lead_reason_fk
  FOREIGN KEY (tenant_id, reason_id) REFERENCES reason_master (tenant_id, id);
CREATE INDEX IF NOT EXISTS lead_reason_idx ON lead (tenant_id, reason_id) WHERE reason_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lead_enquiry_history (
  id                 text PRIMARY KEY CHECK (id ~ '^leh_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text NOT NULL REFERENCES tenant(id),
  lead_id            text NOT NULL,
  outcome            text NOT NULL CHECK (outcome IN ('INTERESTED','NOT_INTERESTED','FOLLOW_UP','DISQUALIFIED')),
  reason_id          text,
  next_follow_up_at  timestamptz,
  note               text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  source             text NOT NULL CHECK (source IN ('LEAD_UPDATE','CALL_OUTCOME','TRANSITION')),
  activity_id        text,
  actor              text NOT NULL,
  occurred_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES lead (tenant_id, id),
  FOREIGN KEY (tenant_id, reason_id) REFERENCES reason_master (tenant_id, id),
  CONSTRAINT lead_enquiry_history_reason_check
    CHECK (outcome NOT IN ('NOT_INTERESTED','DISQUALIFIED') OR reason_id IS NOT NULL),
  CONSTRAINT lead_enquiry_history_follow_up_check
    CHECK (outcome <> 'FOLLOW_UP' OR next_follow_up_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS lead_enquiry_history_lead_idx ON lead_enquiry_history (tenant_id, lead_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS lead_enquiry_history_reason_idx
  ON lead_enquiry_history (tenant_id, reason_id, occurred_at) WHERE reason_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'lead_enquiry_history'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('lead_enquiry_history');
  END IF;
END $$;
GRANT SELECT, INSERT ON lead_enquiry_history TO dsa_app;

-- Default lists for every customer tenant (the same rows as DEFAULT_REASON_MASTERS; TEST-RSN-M113-S pins them). A tenant that
-- already has a code keeps its own row.
INSERT INTO reason_master (id, tenant_id, reason_type, code, label, sort_order, created_by, updated_by)
SELECT 'rsn_' || new_ulid(), t.id, d.reason_type, d.code, d.label, d.sort_order, 'SYSTEM:migration-0113', 'SYSTEM:migration-0113'
  FROM tenant t
 CROSS JOIN (VALUES
   ('NOT_INTERESTED',   'RATE_TOO_HIGH',         'Rate too high',                 10),
   ('NOT_INTERESTED',   'TOOK_LOAN_ELSEWHERE',   'Already took a loan elsewhere', 20),
   ('NOT_INTERESTED',   'NO_LONGER_NEEDED',      'No longer needs the loan',      30),
   ('NOT_INTERESTED',   'AMOUNT_TOO_LOW',        'Offered amount too low',        40),
   ('NOT_INTERESTED',   'CHARGES_TOO_HIGH',      'Fees or charges too high',      50),
   ('NOT_INTERESTED',   'OTHER',                 'Other',                         900),
   ('DISQUALIFIED',     'LOW_CIBIL',             'Low CIBIL score',               10),
   ('DISQUALIFIED',     'INCOME_TOO_LOW',        'Income below lender norms',     20),
   ('DISQUALIFIED',     'AGE_OUT_OF_RANGE',      'Age outside lender norms',      30),
   ('DISQUALIFIED',     'LOCATION_NOT_SERVICED', 'Location not serviced',         40),
   ('DISQUALIFIED',     'DOCUMENTS_UNAVAILABLE', 'Documents not available',       50),
   ('DISQUALIFIED',     'DUPLICATE',             'Duplicate lead',                60),
   ('DISQUALIFIED',     'UNREACHABLE',           'Could not be reached',          70),
   ('DISQUALIFIED',     'OTHER',                 'Other',                         900),
   ('GO_NOT_CONVERTED', 'CUSTOMER_DROPPED',      'Customer stopped responding',   10),
   ('GO_NOT_CONVERTED', 'DOCUMENTS_PENDING',     'Documents never received',      20),
   ('GO_NOT_CONVERTED', 'CHOSE_ANOTHER_LENDER',  'Chose another DSA or bank',     30),
   ('GO_NOT_CONVERTED', 'OTHER',                 'Other',                         900),
   ('LENDER_REJECT',    'LOW_CIBIL',             'Low CIBIL score',               10),
   ('LENDER_REJECT',    'POLICY_MISMATCH',       'Outside lender policy',         20),
   ('LENDER_REJECT',    'INCOME_NOT_VERIFIED',   'Income could not be verified',  30),
   ('LENDER_REJECT',    'HIGH_FOIR',             'Obligations too high (FOIR)',   40),
   ('LENDER_REJECT',    'NEGATIVE_PROFILE',      'Negative profile or employer',  50),
   ('LENDER_REJECT',    'OTHER',                 'Other',                         900)
 ) AS d(reason_type, code, label, sort_order)
 WHERE t.tenant_type <> 'PLATFORM'
ON CONFLICT ON CONSTRAINT reason_master_code_unique DO NOTHING;
