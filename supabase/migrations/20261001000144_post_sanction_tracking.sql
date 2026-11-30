-- Migration 0144 (owner: Devyani, task P4-10 of the multi-lender plan): post-sanction tracking.
-- Why: a sanction letter is not money. Between it and disbursal sit an eNACH mandate, an e-signed agreement, and the
-- documents the bank wants before it releases funds (OTC) or soon after (PDD). Today all of that lives in
-- sanction.conditions, a text[] of sentences copied off the letter: no owner, no due date, no status, so nothing can
-- chase them and cases die quietly between sanction and disbursal.
--
--   sanction_condition   one row per condition, with a status, an owner and a due date, so it can be chased.
--   otc_pdd_item         documents due before (OTC) or after (PDD) disbursal, optionally tied to a document row.
--   sanction_offer       the lender's final terms where they differ from the letter, and when the borrower accepted.
--   sanction (+4 cols)   mandate and e-signature state, which are one-to-one with a sanction and need no table.
--
-- sanction.conditions is left exactly as it is. The screen lists it read-only beside the structured rows, with an
-- action that promotes one into a tracked row. Converting them here instead would create rows with no owner and no
-- due date, and the overdue job would turn every old sanction into noise on the day this ships.
--
-- No existing column is altered and no row is rewritten. Re-runnable: every statement is guarded, so an interrupted
-- hosted apply can be run again.

SET search_path = app, extensions, public;

-- ============================================================================
-- 1. sanction_condition: a condition somebody has to clear
-- ============================================================================
CREATE TABLE IF NOT EXISTS sanction_condition (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES tenant(id),
  sanction_id     text NOT NULL,
  -- The condition as the letter words it. Free text on purpose: banks do not use a controlled vocabulary here.
  text            text NOT NULL CHECK (length(btrim(text)) > 0),
  status          text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'MET', 'WAIVED')),
  -- Whoever has to clear it. Nullable: a condition can be recorded before anyone is put on it, and an unowned
  -- condition still shows on the tab. The overdue job raises its task against this user when it is set.
  owner_user_id   text,
  -- A calendar day, never a timestamp: "PDC cheques within 15 days" is a day, and comparing it against an instant
  -- would make an item overdue at midnight in one zone and not in another.
  due_date        date,
  met_at          timestamptz,
  met_by          text,
  -- MANUAL: typed on the tab. LETTER: promoted from sanction.conditions. FEED: set by a lender status feed
  -- (P1-07's morning sheet or P4-11's API) through the same service, so audit and the rules behave the same way.
  source          text NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'LETTER', 'FEED')),
  lock_version    integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  -- A condition that is MET or WAIVED says when and by whom; one that is OPEN says neither.
  CHECK ((status = 'OPEN') = (met_at IS NULL)),
  CHECK ((met_at IS NULL) = (met_by IS NULL)),
  FOREIGN KEY (tenant_id, sanction_id) REFERENCES sanction (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES app_user (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS sanction_condition_sanction_idx
  ON sanction_condition (tenant_id, sanction_id);

-- The overdue sweep reads only what is still open and dated, so the index carries only those rows.
CREATE INDEX IF NOT EXISTS sanction_condition_due_idx
  ON sanction_condition (tenant_id, due_date)
  WHERE status = 'OPEN' AND due_date IS NOT NULL;

-- ============================================================================
-- 2. otc_pdd_item: a document the bank wants, before or after disbursal
-- ============================================================================
CREATE TABLE IF NOT EXISTS otc_pdd_item (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES tenant(id),
  sanction_id     text NOT NULL,
  -- OTC is wanted before the money moves and blocks disbursal; PDD is owed afterwards and does not.
  kind            text NOT NULL CHECK (kind IN ('OTC', 'PDD')),
  description     text NOT NULL CHECK (length(btrim(description)) > 0),
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RECEIVED', 'WAIVED')),
  -- There is no OVERDUE status on purpose: overdue is due_date < today and is derived wherever it is shown. A stored
  -- flag would be a second source of truth, and it would be wrong for as long as the job failed to run.
  due_date        date,
  -- Set once the document itself is uploaded. Nullable: an item can be marked RECEIVED against a physical original
  -- (property papers, PDC cheques) that never becomes a file in this system.
  document_id     text,
  received_at     timestamptz,
  received_by     text,
  lock_version    integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  CHECK ((status = 'RECEIVED') = (received_at IS NOT NULL)),
  CHECK ((received_at IS NULL) = (received_by IS NULL)),
  FOREIGN KEY (tenant_id, sanction_id) REFERENCES sanction (tenant_id, id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES document (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS otc_pdd_item_sanction_idx
  ON otc_pdd_item (tenant_id, sanction_id);

CREATE INDEX IF NOT EXISTS otc_pdd_item_due_idx
  ON otc_pdd_item (tenant_id, due_date)
  WHERE status = 'PENDING' AND due_date IS NOT NULL;

-- ============================================================================
-- 3. sanction_offer: the final terms, where they differ from the letter
-- ============================================================================
-- sanction already holds the letter's amount, tenure and rate. This holds what was actually agreed after any
-- negotiation, which is what the borrower signs and what the EMI is built from. Every column is nullable: an offer
-- row exists as soon as one term is settled, and the others fall back to the sanction.
CREATE TABLE IF NOT EXISTS sanction_offer (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL REFERENCES tenant(id),
  sanction_id         text NOT NULL,
  final_amount        numeric(18,2) CHECK (final_amount IS NULL OR final_amount > 0),
  final_tenure_months integer CHECK (final_tenure_months IS NULL OR final_tenure_months >= 1),
  final_rate_value    numeric(7,4) CHECK (final_rate_value IS NULL OR final_rate_value > 0),
  final_rate_type     text CHECK (final_rate_type IS NULL OR final_rate_type IN ('FIXED', 'FLOATING')),
  emi_amount          numeric(18,2) CHECK (emi_amount IS NULL OR emi_amount > 0),
  processing_fee      numeric(18,2) CHECK (processing_fee IS NULL OR processing_fee >= 0),
  -- A calendar day, like every other date here.
  accepted_on         date,
  notes               text,
  lock_version        integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  -- One offer per sanction: a second would leave the screen choosing which terms are real.
  UNIQUE (tenant_id, sanction_id),
  FOREIGN KEY (tenant_id, sanction_id) REFERENCES sanction (tenant_id, id)
);

-- ============================================================================
-- 4. sanction: mandate and e-signature state
-- ============================================================================
-- One mandate and one agreement per sanction, so these are columns rather than a table. NOT_REQUIRED is a real
-- answer: a top-up against an existing mandate needs no new one, and recording that stops it being chased.
ALTER TABLE sanction ADD COLUMN IF NOT EXISTS mandate_status text NOT NULL DEFAULT 'NOT_STARTED';
ALTER TABLE sanction ADD COLUMN IF NOT EXISTS mandate_reference text;
ALTER TABLE sanction ADD COLUMN IF NOT EXISTS esign_status text NOT NULL DEFAULT 'NOT_STARTED';
ALTER TABLE sanction ADD COLUMN IF NOT EXISTS esign_completed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sanction_mandate_status_check') THEN
    ALTER TABLE sanction ADD CONSTRAINT sanction_mandate_status_check
      CHECK (mandate_status IN ('NOT_STARTED', 'INITIATED', 'REGISTERED', 'FAILED', 'NOT_REQUIRED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sanction_esign_status_check') THEN
    ALTER TABLE sanction ADD CONSTRAINT sanction_esign_status_check
      CHECK (esign_status IN ('NOT_STARTED', 'SENT', 'SIGNED', 'DECLINED', 'NOT_REQUIRED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sanction_esign_completed_check') THEN
    ALTER TABLE sanction ADD CONSTRAINT sanction_esign_completed_check
      CHECK ((esign_status = 'SIGNED') = (esign_completed_at IS NOT NULL));
  END IF;
END $$;

-- ============================================================================
-- 5. Row-level security, grants and touch triggers
-- ============================================================================
-- enable_tenant_rls (migration 0000) runs a bare CREATE POLICY with no IF NOT EXISTS, so calling it twice fails and,
-- this being one transaction, rolls the whole migration back. Guarded so 0144 stays safe to retry.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sanction_condition', 'otc_pdd_item', 'sanction_offer'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'app' AND tablename = t AND policyname = 'tenant_isolation'
    ) THEN
      EXECUTE format('CALL enable_tenant_rls(%L)', 'app.' || t);
    END IF;
  END LOOP;
END $$;

-- No DELETE: a condition that was raised in error is WAIVED, which leaves the decision visible. Removing the row
-- would take the audit trail's subject with it.
GRANT SELECT, INSERT, UPDATE ON sanction_condition TO dsa_app;
GRANT SELECT, INSERT, UPDATE ON otc_pdd_item TO dsa_app;
GRANT SELECT, INSERT, UPDATE ON sanction_offer TO dsa_app;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sanction_condition', 'otc_pdd_item', 'sanction_offer'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = t || '_touch') THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_row()',
        t || '_touch', t
      );
    END IF;
  END LOOP;
END $$;
