-- 20261001000123_product_variants.sql  (owner: Dipanshu — lenders, matching, reporting, applications; task P4-04)
-- Product variants: balance transfer, top-up, insurance cross-sell. Additive, forward-only and idempotent: applying it twice
-- changes nothing. Every application that exists today becomes FRESH (the column default), so old files stay valid.
-- Not applied to the hosted project by this file: the owner applies it through the one-transaction wrapper, with
-- tools/sql/batch/123.verify.sql passing before (expect FAIL rows) and after (expect none). Rollback: tools/sql/batch/123.rollback.sql.
--   loan_application.product_variant         FRESH, BALANCE_TRANSFER or TOP_UP.
--   loan_application.top_up_of_application_id the disbursed application a top-up adds to; set exactly when the variant is TOP_UP.
--                                             The API checks it is the same customer's and disbursed.
--   application_transfer_detail              one row per balance-transfer application: the loan being moved (lender name, outstanding
--                                             principal, current EMI, months paid). No loan account number column: account numbers are
--                                             not stored in the MVP (S3 rule), and the API refuses one with 422.
--   application_insurance_line               insurance sold with the loan (credit life, health, property): premium, provider and the
--                                             commission category the commission engine reads (INS_CREDIT_LIFE, INS_HEALTH,
--                                             INS_PROPERTY). Removed lines keep their row (removed_at) for the audit trail.
-- No new permission: creating and editing use application.create and application.update, reading application.read.
SET search_path = app, extensions, public;

ALTER TABLE loan_application ADD COLUMN IF NOT EXISTS product_variant text NOT NULL DEFAULT 'FRESH';
ALTER TABLE loan_application ADD COLUMN IF NOT EXISTS top_up_of_application_id text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'loan_application_product_variant_check') THEN
    ALTER TABLE loan_application ADD CONSTRAINT loan_application_product_variant_check
      CHECK (product_variant IN ('FRESH', 'BALANCE_TRANSFER', 'TOP_UP'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'loan_application_top_up_check') THEN
    ALTER TABLE loan_application ADD CONSTRAINT loan_application_top_up_check
      CHECK ((product_variant = 'TOP_UP') = (top_up_of_application_id IS NOT NULL) AND top_up_of_application_id IS DISTINCT FROM id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'loan_application_top_up_fkey') THEN
    ALTER TABLE loan_application ADD CONSTRAINT loan_application_top_up_fkey
      FOREIGN KEY (tenant_id, top_up_of_application_id) REFERENCES loan_application (tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS loan_application_top_up_idx
  ON loan_application (tenant_id, top_up_of_application_id) WHERE top_up_of_application_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS application_transfer_detail (
  id                     text PRIMARY KEY,
  tenant_id              text NOT NULL REFERENCES tenant(id),
  application_id         text NOT NULL,
  existing_lender_name   text NOT NULL CHECK (char_length(existing_lender_name) BETWEEN 2 AND 120),
  outstanding_principal  numeric(18,2) NOT NULL CHECK (outstanding_principal > 0),
  current_emi            numeric(18,2) NOT NULL CHECK (current_emi > 0),
  months_paid            integer NOT NULL CHECK (months_paid BETWEEN 0 AND 480),
  currency               text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  lock_version           integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, application_id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id)
);
CREATE OR REPLACE TRIGGER application_transfer_detail_touch BEFORE UPDATE ON application_transfer_detail
  FOR EACH ROW EXECUTE FUNCTION touch_row();

CREATE TABLE IF NOT EXISTS application_insurance_line (
  id                   text PRIMARY KEY,
  tenant_id            text NOT NULL REFERENCES tenant(id),
  application_id       text NOT NULL,
  insurance_type       text NOT NULL CHECK (insurance_type IN ('CREDIT_LIFE', 'HEALTH', 'PROPERTY')),
  commission_category  text NOT NULL CHECK (commission_category IN ('INS_CREDIT_LIFE', 'INS_HEALTH', 'INS_PROPERTY')),
  premium              numeric(14,2) NOT NULL CHECK (premium > 0),
  currency             text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  provider             text NOT NULL CHECK (char_length(provider) BETWEEN 2 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  removed_at           timestamptz,
  removed_by           text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id),
  CONSTRAINT application_insurance_line_category_check CHECK (commission_category = 'INS_' || insurance_type),
  CONSTRAINT application_insurance_line_removed_check CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE INDEX IF NOT EXISTS application_insurance_line_app_idx
  ON application_insurance_line (tenant_id, application_id) WHERE removed_at IS NULL;

-- Row-level security (tenant_id = app_tenant()). enable_tenant_rls creates the policy, so skip it when the policy exists.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'application_transfer_detail' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.application_transfer_detail');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'application_insurance_line' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.application_insurance_line');
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON application_transfer_detail TO dsa_app;  -- switching a file away from BT deletes it
GRANT SELECT, INSERT, UPDATE ON application_insurance_line TO dsa_app;          -- removal is a soft delete (removed_at)
