-- M-163 (renumbered from a second 0161 on 2026-12-04: 0161 is message_send_grants, already applied to hosted). Owner: Vaibhav.
-- DEF-25 (regression test 2026-12-04): lead updates write lead.qual_monthly_income, so every lead transition and assignment returned 500
-- until this column exists. Idempotent (ADD COLUMN IF NOT EXISTS).
-- TC-WF3-003 (Workflow 3): the monthly income entered when a lead is qualified is kept on the lead, so that conversion can carry it
-- to the customer profile. Additive: one nullable column on lead. No grant or policy changes (lead is already granted to dsa_app).
SET search_path = app, extensions, public;

ALTER TABLE lead ADD COLUMN IF NOT EXISTS qual_monthly_income numeric(18,2)
  CHECK (qual_monthly_income IS NULL OR qual_monthly_income >= 0);
