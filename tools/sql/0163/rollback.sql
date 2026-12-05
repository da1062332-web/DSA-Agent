-- Roll back migration 0163 (lead.qual_monthly_income). Owner: Vaibhav. WRITES. Run inside the one-transaction wrapper.
-- Drops the column and the qualified incomes it holds. The lead code from commit 4fe21b32 writes this column on every lead update,
-- so after a rollback every lead transition and assignment fails again (DEF-25) until that code is reverted too.
BEGIN;
SET search_path = app, extensions, public;

ALTER TABLE lead DROP COLUMN IF EXISTS qual_monthly_income;

COMMIT;
