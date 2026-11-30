-- Migration 0108 (owner: Vaibhav, task P4-06 business masters).
--
--   1. tenant_master_override: a tenant adds its own value to a platform master list, renames one, or hides one it does not use.
--      Tenant-scoped with RLS; one row per (tenant, dataset, code). Rows are never deleted: hiding sets is_active false, so a
--      value used on an old record still has its label.
--   2. master_dataset_version: one version number per platform dataset, raised by a trigger whenever master_data_item changes, so
--      clients and the API can cache a list and know when it is stale. Readable by everyone, written only through the trigger.
--   3. Prefix-search indexes on master_data_item (code and lower-case label), so a 20,000-row pincode list answers in milliseconds.
--   4. Platform lists that P4-06 needs and did not exist: industries, constitutions, end uses, property types. Inserted with
--      ON CONFLICT DO NOTHING, so an operator's later edits are kept and a second run changes nothing.
--      Pincodes (India Post) and IFSC (RBI) are large public files and are not in this migration: tools/masters/build-master-seed.ts
--      turns the downloaded files into an idempotent SQL file that is applied separately.
--      The document master is the existing per-tenant document_type table (documents module); it is read, not copied.
-- Additive and idempotent.

SET search_path = app, extensions, public;

-- 1. tenant_master_override ----------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenant_master_override (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL REFERENCES tenant(id),
  dataset       text NOT NULL CHECK (dataset ~ '^[a-z][a-z_]{1,39}$'),
  code          text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$'),
  label         text CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 160),
  is_active     boolean NOT NULL DEFAULT true,
  lock_version  integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, dataset, code)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'tenant_master_override_touch') THEN
    CREATE TRIGGER tenant_master_override_touch BEFORE UPDATE ON tenant_master_override FOR EACH ROW EXECUTE FUNCTION touch_row();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'app.tenant_master_override'::regclass AND polname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('tenant_master_override');
  END IF;
END $$;

GRANT SELECT, INSERT ON tenant_master_override TO dsa_app;
GRANT UPDATE (label, is_active, updated_by) ON tenant_master_override TO dsa_app;

-- 2. master_dataset_version ----------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS master_dataset_version (
  dataset     text PRIMARY KEY,
  version     bigint NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE master_dataset_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE master_dataset_version FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS master_version_read ON master_dataset_version;
CREATE POLICY master_version_read ON master_dataset_version FOR SELECT USING (true);
GRANT SELECT ON master_dataset_version TO dsa_app;

-- Runs as the table owner so the version moves whoever changed the list (the platform realm, or an operator's import).
CREATE OR REPLACE FUNCTION bump_master_dataset_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS
$$ BEGIN
  INSERT INTO app.master_dataset_version (dataset, version, updated_at)
  SELECT DISTINCT d, 1, now() FROM (SELECT dataset AS d FROM changed) s
  ON CONFLICT (dataset) DO UPDATE SET version = app.master_dataset_version.version + 1, updated_at = now();
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION bump_master_dataset_version() FROM PUBLIC;

DROP TRIGGER IF EXISTS master_data_item_version_ins ON master_data_item;
DROP TRIGGER IF EXISTS master_data_item_version_upd ON master_data_item;
CREATE TRIGGER master_data_item_version_ins AFTER INSERT ON master_data_item
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION bump_master_dataset_version();
CREATE TRIGGER master_data_item_version_upd AFTER UPDATE ON master_data_item
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION bump_master_dataset_version();

-- 3. Prefix search -------------------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS master_data_item_code_prefix  ON master_data_item (dataset, code text_pattern_ops);
CREATE INDEX IF NOT EXISTS master_data_item_label_prefix ON master_data_item (dataset, lower(label) text_pattern_ops);

-- 4. Platform lists ------------------------------------------------------------------------------------------------------------------
INSERT INTO master_data_item (dataset, code, label, is_active, metadata, created_by) VALUES
  ('constitutions', 'INDIVIDUAL',     'Individual',                         true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'PROPRIETORSHIP', 'Sole proprietorship',                true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'PARTNERSHIP',    'Partnership firm',                   true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'LLP',            'Limited liability partnership',      true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'PRIVATE_LTD',    'Private limited company',            true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'PUBLIC_LTD',     'Public limited company',             true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'OPC',            'One person company',                 true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'HUF',            'Hindu undivided family',             true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'TRUST',          'Trust',                              true, '{}'::jsonb, 'SYSTEM:migration'),
  ('constitutions', 'SOCIETY',        'Society',                            true, '{}'::jsonb, 'SYSTEM:migration'),

  ('industries', 'AGRICULTURE',       'Agriculture and allied activities',  true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'MANUFACTURING',     'Manufacturing',                      true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'CONSTRUCTION',      'Construction and real estate',       true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'TRADING_WHOLESALE', 'Wholesale trade',                    true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'TRADING_RETAIL',    'Retail trade',                       true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'TRANSPORT',         'Transport and logistics',            true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'HOSPITALITY',       'Hotels and restaurants',             true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'IT_SERVICES',       'Information technology and software', true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'HEALTHCARE',        'Healthcare and pharmaceuticals',     true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'EDUCATION',         'Education and training',             true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'FINANCIAL_SERVICES','Financial services',                 true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'PROFESSIONAL',      'Professional services',              true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'TEXTILES',          'Textiles and garments',              true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'FOOD_PROCESSING',   'Food processing',                    true, '{}'::jsonb, 'SYSTEM:migration'),
  ('industries', 'OTHER_SERVICES',    'Other services',                     true, '{}'::jsonb, 'SYSTEM:migration'),

  ('end_uses', 'HOME_PURCHASE',       'Purchase of a home',                 true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'HOME_CONSTRUCTION',   'Construction of a home',             true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'HOME_IMPROVEMENT',    'Home renovation or extension',       true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'PLOT_PURCHASE',       'Purchase of a plot',                 true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'BALANCE_TRANSFER',    'Balance transfer of an existing loan', true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'WORKING_CAPITAL',     'Working capital',                    true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'BUSINESS_EXPANSION',  'Business expansion',                 true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'MACHINERY_PURCHASE',  'Purchase of machinery or equipment', true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'DEBT_CONSOLIDATION',  'Consolidation of existing debt',     true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'EDUCATION',           'Education',                          true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'MEDICAL',             'Medical expenses',                   true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'WEDDING',             'Wedding expenses',                   true, '{}'::jsonb, 'SYSTEM:migration'),
  ('end_uses', 'PERSONAL_OTHER',      'Other personal use',                 true, '{}'::jsonb, 'SYSTEM:migration'),

  ('property_types', 'FLAT',          'Flat or apartment',                  true, '{"category":"RESIDENTIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'INDEPENDENT_HOUSE', 'Independent house or bungalow',  true, '{"category":"RESIDENTIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'ROW_HOUSE',     'Row house',                          true, '{"category":"RESIDENTIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'RESIDENTIAL_PLOT', 'Residential plot',                true, '{"category":"RESIDENTIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'SHOP',          'Shop',                               true, '{"category":"COMMERCIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'OFFICE',        'Office space',                       true, '{"category":"COMMERCIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'COMMERCIAL_PLOT', 'Commercial plot',                  true, '{"category":"COMMERCIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'INDUSTRIAL',    'Industrial shed or unit',            true, '{"category":"INDUSTRIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'WAREHOUSE',     'Warehouse',                          true, '{"category":"INDUSTRIAL"}'::jsonb, 'SYSTEM:migration'),
  ('property_types', 'MIXED_USE',     'Mixed-use building',                 true, '{"category":"MIXED"}'::jsonb, 'SYSTEM:migration')
ON CONFLICT (dataset, code) DO NOTHING;

-- Start every existing dataset at version 1 (the trigger keeps them current from now on).
INSERT INTO master_dataset_version (dataset)
SELECT DISTINCT dataset FROM master_data_item
ON CONFLICT (dataset) DO NOTHING;
