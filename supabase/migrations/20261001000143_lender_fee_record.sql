-- Migration 0143 (owner: Devyani, task P4-09 of the multi-lender plan): lender fee tracking.
-- Why: a lender charges the borrower an IMD, a login fee or a processing fee before it will look at the file, and
-- the case sits frozen at the bank until that fee is paid. Nobody in the CRM can see whether it was, so it is
-- discovered by phoning the bank. lender_case has no fee fields and no fee table exists.
--
--   lender_fee_record   one row per fee a lender charged on a case: what it was, how much, whether it was paid,
--                       and the lender's own receipt reference as the only evidence the DSA is allowed to hold.
--
-- WHAT THIS TABLE DELIBERATELY CANNOT DO. Under the RBI Digital Lending Directions a DSA must never collect, hold
-- or route borrower loan money through its own accounts. So this is a record of a payment made TO THE LENDER, not
-- a payment this system takes: there is no gateway reference, no settlement column, no DSA-side receipt, and no
-- endpoint in P4-09 accepts a payment. The absence is the design, not an omission to be filled in later.
--
-- receipt_ref is guarded in the database as well as in the API. `freeTextNoS3` already refuses an account-shaped or
-- PAN-shaped string on the way in, but a later import, a backfill or a second code path would not go through it, and
-- CLAUDE.md's data-protection rule is that UTR, loan account and bank details are NOT stored in the MVP. So the
-- CHECK below refuses any run of nine or more digits and anything PAN-shaped, the same way 0134 guards extracted
-- document fields. A real lender reference carries letters (HDFC/IMD/2026/8842) and passes; a bare 12-digit UTR
-- cannot be stored here by any route at all.
--
-- Money is numeric(18,2) in rupees, not integer paise. Paise is right for commission, which this system COMPUTES
-- and which must reconcile to the paisa against a lender's statement. A fee is an amount somebody else charged,
-- recorded as reported, and it never enters commission arithmetic, so there is nothing to protect from rounding.
-- sanction_offer (0144) set the same precedent for amounts that are recorded rather than derived.
--
-- No existing table, column or row is touched. Re-runnable: every statement is guarded, so an interrupted hosted
-- apply can be run again.

SET search_path = app, extensions, public;

-- ============================================================================
-- 1. lender_fee_record
-- ============================================================================
CREATE TABLE IF NOT EXISTS lender_fee_record (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES tenant(id),
  lender_case_id  text NOT NULL,
  -- IMD is the Initial Money Deposit a lender wants up front; LOGIN is charged to open the file; PROCESSING is the
  -- lender's own fee on sanction. OTHER exists so an unusual charge is recorded rather than forced into a wrong box.
  fee_type        text NOT NULL CHECK (fee_type IN ('IMD', 'PROCESSING', 'LOGIN', 'OTHER')),
  amount          numeric(18,2) NOT NULL CHECK (amount > 0),
  -- How the borrower paid the lender. Nullable: an expected fee has no mode yet, and the DSA is often told the
  -- amount before it is told how it was settled. CASH_AT_BANK is the borrower paying the branch directly; there is
  -- no mode that routes money through the DSA, because no such mode is permitted.
  mode            text CHECK (mode IS NULL OR mode IN ('CHEQUE', 'ONLINE', 'DD', 'CASH_AT_BANK', 'OTHER')),
  -- The LENDER's receipt reference, never the DSA's. Nullable on purpose: ops frequently know a fee was paid before
  -- the receipt reaches them, and requiring one here would push somebody to invent a value, which is worse than a
  -- null. See the header for why the shape of this string is constrained.
  receipt_ref     text CHECK (
                    receipt_ref IS NULL OR (
                      length(btrim(receipt_ref)) > 0
                      AND receipt_ref !~ '[0-9]{9,}'
                      AND receipt_ref !~* '[A-Z]{5}[0-9]{4}[A-Z]'
                    )
                  ),
  -- A calendar day, never a timestamp: a bank receipt is dated, not timed, and comparing a day against an instant
  -- would move the date for anyone not on UTC. The same reasoning as every other date in this lane.
  paid_on         date,
  status          text NOT NULL DEFAULT 'EXPECTED'
                    CHECK (status IN ('EXPECTED', 'PAID', 'REFUNDED', 'WAIVED')),
  notes           text,
  lock_version    integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  -- A fee that reached the lender is dated; one still expected or waived is not. REFUNDED keeps its paid_on: the
  -- money did move on that day, and the refund is why the row is no longer PAID.
  CHECK ((status IN ('PAID', 'REFUNDED')) = (paid_on IS NOT NULL)),
  -- There is no OVERDUE status: overdue is "still EXPECTED and recorded more than three days ago", derived wherever
  -- it is shown. A stored flag would be a second source of truth and would be wrong whenever the job had not run.
  FOREIGN KEY (tenant_id, lender_case_id) REFERENCES lender_case (tenant_id, id)
);

-- The fees card reads one case at a time.
CREATE INDEX IF NOT EXISTS lender_fee_record_case_idx
  ON lender_fee_record (tenant_id, lender_case_id);

-- The reminder sweep reads only fees that are still expected, so the index carries only those rows. created_at is
-- the clock it works from: the day the DSA learned the fee was due is the only date an unpaid fee has.
CREATE INDEX IF NOT EXISTS lender_fee_record_expected_idx
  ON lender_fee_record (tenant_id, created_at)
  WHERE status = 'EXPECTED';

-- ============================================================================
-- 2. Row-level security, grants and the touch trigger
-- ============================================================================
-- enable_tenant_rls (migration 0000) runs a bare CREATE POLICY with no IF NOT EXISTS, so calling it twice fails and,
-- this being one transaction, rolls the whole migration back. Guarded so 0143 stays safe to retry.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'app' AND tablename = 'lender_fee_record' AND policyname = 'tenant_isolation'
  ) THEN
    CALL enable_tenant_rls('app.lender_fee_record');
  END IF;
END $$;

-- No DELETE: a fee recorded in error is WAIVED, which leaves the decision and its author visible. Deleting the row
-- would take the audit trail's subject with it, and a fee is exactly the kind of record somebody later disputes.
GRANT SELECT, INSERT, UPDATE ON lender_fee_record TO dsa_app;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lender_fee_record_touch') THEN
    CREATE TRIGGER lender_fee_record_touch
      BEFORE UPDATE ON lender_fee_record
      FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
END $$;
