-- Migration 0146 (owner: Devyani, task P2-02 of the multi-lender plan): per-lender statement mapping.
-- Why: a lender's monthly remittance statement is read today by guessing. parseCsvFeed (statement-parser.ts) decides
-- a file is a statement if its header row happens to contain one of the words "loan", "account", "customer",
-- "commission" or "disburs", and infers the columns from there. A bank that words its header differently is parsed
-- wrongly and in silence, and the amounts that come out of it are what the DSA believes it was paid.
--
--   lender_statement_mapping   one row per lender: which column holds what, how it writes dates, how it writes a
--                              negative, and which sheet to read. Stated once, per lender, by a person.
--
-- This is the same lesson as the MIS import in 0140, applied to the money side. Date format in particular is stated
-- rather than sniffed: a day-first date read month-first is a valid but wrong date on twelve days of every month,
-- and nothing downstream would flag it.
--
-- negative_notation exists because a clawback arrives as a negative line. Indian bank statements write one either as
-- -1,234.00 or as (1,234.00), and a parser that does not know which will read a reversal as a payment — the exact
-- error this task exists to catch. There is no default that is safe to guess, so the column states it.
--
-- OPT-IN BY DESIGN. A lender with no row here keeps the existing behaviour unchanged, so nothing that reconciles
-- today starts failing tomorrow. The mapping is what a tenant adds when it wants the guessing to stop.
--
-- No existing table, column or row is touched. Re-runnable: every statement is guarded.

SET search_path = app, extensions, public;

-- ============================================================================
-- 1. lender_statement_mapping
-- ============================================================================
CREATE TABLE IF NOT EXISTS lender_statement_mapping (
  id                text PRIMARY KEY,
  tenant_id         text NOT NULL REFERENCES tenant(id),
  lender_id         text NOT NULL,
  -- Column heading in the lender's file -> the field it holds (loanAccount, customerName, disbursedAmount,
  -- commissionAmount, taxDeducted, paidOn). Validated in the service against STATEMENT_TARGET_FIELDS, so the set of
  -- legal field names lives in one place rather than in a CHECK that a later field would have to migrate.
  column_map        jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Stated per lender, never guessed per row. Same list as lender_mis_mapping (0140) so a tenant meets one
  -- vocabulary across both imports.
  date_format       text NOT NULL DEFAULT 'DD-MM-YYYY'
                    CHECK (date_format IN ('DD-MM-YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD', 'DD-MMM-YYYY')),
  -- How this lender writes a reversal. MINUS: -1234.00. BRACKETS: (1234.00), the Excel accounting convention.
  -- Reading a bracketed reversal as a payment would turn money taken back into money received.
  negative_notation text NOT NULL DEFAULT 'MINUS' CHECK (negative_notation IN ('MINUS', 'BRACKETS')),
  -- A few lenders send a file whose first row is already data.
  has_header_row    boolean NOT NULL DEFAULT true,
  -- Which sheet of a workbook holds the statement. NULL means the first one. Ignored for CSV and MT940.
  sheet_name        text CHECK (sheet_name IS NULL OR length(btrim(sheet_name)) > 0),
  -- Bumped on every save, so an imported batch can record which version of the mapping read it.
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  last_import_at    timestamptz,
  lock_version      integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  -- One mapping per lender per tenant: an import must not have to choose between two.
  UNIQUE (tenant_id, lender_id),
  FOREIGN KEY (tenant_id, lender_id) REFERENCES lender (tenant_id, id)
);

-- ============================================================================
-- 2. Row-level security, grants and the touch trigger
-- ============================================================================
-- enable_tenant_rls (migration 0000) runs a bare CREATE POLICY with no IF NOT EXISTS, so calling it twice fails and,
-- this being one transaction, rolls the whole migration back. Guarded so 0146 stays safe to retry.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'app' AND tablename = 'lender_statement_mapping' AND policyname = 'tenant_isolation'
  ) THEN
    CALL enable_tenant_rls('app.lender_statement_mapping');
  END IF;
END $$;

-- No DELETE, as for lender_mis_mapping: a statement already imported recorded which mapping version read it, and
-- deleting the row would leave that reference pointing at nothing. A mapping is replaced by editing it, which bumps
-- the version and leaves the history intact.
GRANT SELECT, INSERT, UPDATE ON lender_statement_mapping TO dsa_app;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lender_statement_mapping_touch') THEN
    CREATE TRIGGER lender_statement_mapping_touch
      BEFORE UPDATE ON lender_statement_mapping
      FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
END $$;
