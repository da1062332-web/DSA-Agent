-- TC-WF3-003 (Workflow 3): the monthly income entered when a lead is qualified is kept on the lead, so that conversion can carry it
-- to the customer profile. Additive: one nullable column on lead. No grant or policy changes (lead is already granted to dsa_app).
ALTER TABLE lead ADD COLUMN IF NOT EXISTS qual_monthly_income numeric(18,2)
  CHECK (qual_monthly_income IS NULL OR qual_monthly_income >= 0);
