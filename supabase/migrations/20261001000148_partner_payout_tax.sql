-- Migration 0148: tax on partner payouts, TDS (section 194H) and GST (F-01). Owner: Devyani (finance lane).
--
-- When the DSA pays a Sub-DSA or connector its commission it must deduct tax at source, deposit it and report it each
-- quarter; a GST-registered partner adds GST to its own invoice. commission_payable has no tax fields, so the payout
-- paid the gross and the DSA's accountant rebuilt the deduction by hand. This adds:
--
--   connector_tax_profile  one row per partner: GST registered or not, whether its PAN is operative, and a
--                          lower-deduction certificate (section 197) with its rate and validity. No row means the
--                          defaults: not GST registered, PAN operative, no certificate.
--   payout_tax_line        the tax worked out on one payout line when the payable joins a payout: gross, GST, TDS
--                          rate and amount, net, and the financial year and quarter it is reported in. The net is
--                          what the bank file pays. net = gross + GST - TDS is a CHECK, so no route can store a line
--                          that does not add up.
--   setting rows           finance.tdsRateBps, finance.tdsThresholdRupees, finance.tdsNoPanRateBps and
--                          finance.partnerGstRateBps for every existing tenant (M-082 `setting`, TENANT scope). They
--                          are data, edited in Settings, and the API refuses to tax a payout when one is missing.
--                          The values seeded are the statutory ones at the time of writing (2%, Rs 20,000 a year,
--                          20% under section 206AA, 18% GST) and must be confirmed with each tenant's accountant.
--
-- Additive: two new tables and new setting rows. No existing table, column or row is altered, and a payout created
-- before this migration keeps its gross total and has no tax lines.
-- Re-runnable: every statement is guarded, and the setting seed is ON CONFLICT DO NOTHING so a value a tenant has
-- already changed is never overwritten.
SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS connector_tax_profile (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL REFERENCES tenant(id),
  connector_id     text NOT NULL,
  gst_registered   boolean NOT NULL DEFAULT false,
  -- A connector always has a PAN on file (connector.pan_hash is NOT NULL), so the no-PAN rate is reached through this:
  -- a PAN that is inoperative (not linked to Aadhaar, section 139AA) is treated as no PAN.
  pan_operative    boolean NOT NULL DEFAULT true,
  ldc_rate_bps     integer CHECK (ldc_rate_bps IS NULL OR ldc_rate_bps BETWEEN 0 AND 10000),
  ldc_valid_from   date,
  ldc_valid_to     date,
  lock_version     integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, connector_id),
  FOREIGN KEY (tenant_id, connector_id) REFERENCES connector (tenant_id, id),
  -- A certificate is its rate and both dates, or nothing: a rate with no end date would apply for ever.
  CONSTRAINT connector_tax_profile_ldc_complete CHECK (
    (ldc_rate_bps IS NULL AND ldc_valid_from IS NULL AND ldc_valid_to IS NULL)
    OR (ldc_rate_bps IS NOT NULL AND ldc_valid_from IS NOT NULL AND ldc_valid_to IS NOT NULL
        AND ldc_valid_from <= ldc_valid_to))
);

CREATE TABLE IF NOT EXISTS payout_tax_line (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL REFERENCES tenant(id),
  payable_id       text NOT NULL,
  payout_id        text NOT NULL,
  payout_line_id   text NOT NULL,
  connector_id     text NOT NULL,
  -- Rupees with two decimals, like commission_payable.amount; every amount is whole paise.
  gross            numeric(18,2) NOT NULL CHECK (gross >= 0),
  gst_rate_bps     integer NOT NULL DEFAULT 0 CHECK (gst_rate_bps BETWEEN 0 AND 10000),
  gst_amount       numeric(18,2) NOT NULL DEFAULT 0 CHECK (gst_amount >= 0),
  tds_rate_bps     integer NOT NULL CHECK (tds_rate_bps BETWEEN 0 AND 10000),
  tds_basis        text NOT NULL CHECK (tds_basis IN ('STANDARD', 'NO_PAN', 'LOWER_DEDUCTION', 'BELOW_THRESHOLD')),
  tds_amount       numeric(18,2) NOT NULL CHECK (tds_amount >= 0),
  net              numeric(18,2) NOT NULL CHECK (net >= 0),
  -- Indian financial year as '2026-27' and its quarter (1 = April to June). Set when the line is made and moved to
  -- the payment date's quarter when the payout is paid.
  financial_year   text NOT NULL CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  quarter          smallint NOT NULL CHECK (quarter BETWEEN 1 AND 4),
  -- What the register prints, as it was when the tax was deducted: the masked PAN (never the PAN) and the name.
  pan_masked       text,
  party_name       text,
  status           text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'VOID', 'REVERSED')),
  paid_on          date,
  reversed_at      timestamptz,
  lock_version     integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  UNIQUE (tenant_id, id),
  -- One tax line per payout line. A payable that leaves a payout and joins another gets a new line there.
  UNIQUE (tenant_id, payout_line_id),
  FOREIGN KEY (tenant_id, payable_id) REFERENCES commission_payable (tenant_id, id),
  FOREIGN KEY (tenant_id, payout_id) REFERENCES payout_request (tenant_id, id),
  FOREIGN KEY (tenant_id, payout_line_id) REFERENCES payout_line (tenant_id, id),
  CONSTRAINT payout_tax_line_net_adds_up CHECK (net = gross + gst_amount - tds_amount),
  -- Only a paid line has a payment date, and a reversal can only reverse a line that was paid.
  CONSTRAINT payout_tax_line_paid_on_check CHECK ((status IN ('PAID', 'REVERSED')) = (paid_on IS NOT NULL)),
  CONSTRAINT payout_tax_line_reversed_check CHECK ((status = 'REVERSED') = (reversed_at IS NOT NULL))
);

-- The threshold reads a partner's live lines in one financial year; the register reads paid lines by payment date.
CREATE INDEX IF NOT EXISTS payout_tax_line_partner_year_idx
  ON payout_tax_line (tenant_id, connector_id, financial_year) WHERE status IN ('PENDING', 'PAID');
CREATE INDEX IF NOT EXISTS payout_tax_line_paid_on_idx
  ON payout_tax_line (tenant_id, paid_on) WHERE status IN ('PAID', 'REVERSED');
CREATE INDEX IF NOT EXISTS payout_tax_line_payable_idx ON payout_tax_line (tenant_id, payable_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'connector_tax_profile' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.connector_tax_profile');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'app' AND tablename = 'payout_tax_line' AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('app.payout_tax_line');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'connector_tax_profile_touch') THEN
    CREATE TRIGGER connector_tax_profile_touch BEFORE UPDATE ON connector_tax_profile
      FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'payout_tax_line_touch') THEN
    CREATE TRIGGER payout_tax_line_touch BEFORE UPDATE ON payout_tax_line
      FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
END $$;

-- No DELETE: a tax line that no longer applies is VOID or REVERSED, so the register and the audit trail keep it.
GRANT SELECT, INSERT, UPDATE ON connector_tax_profile, payout_tax_line TO dsa_app;

-- The tenant settings. Statutory values at the time of writing, to be confirmed with each tenant's accountant; a
-- tenant that has already set a key keeps its value.
INSERT INTO setting (id, tenant_id, scope_type, scope_id, key, value, locked, created_by, updated_by)
SELECT 'set_' || upper(substr(md5('m148:' || t.id || ':' || k.key), 1, 26)),
       t.id, 'TENANT', t.id, k.key, k.value, false, 'system:migration-0148', 'system:migration-0148'
  FROM tenant t
 CROSS JOIN (VALUES
   ('finance.tdsRateBps',         '200'::jsonb),
   ('finance.tdsThresholdRupees', '20000'::jsonb),
   ('finance.tdsNoPanRateBps',    '2000'::jsonb),
   ('finance.partnerGstRateBps',  '1800'::jsonb)
 ) AS k(key, value)
ON CONFLICT (tenant_id, scope_type, scope_id, key) DO NOTHING;
