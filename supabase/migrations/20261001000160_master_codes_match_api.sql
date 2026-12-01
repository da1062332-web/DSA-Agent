-- Migration 0160 (owner: Vaibhav, task P4-06 business masters; number 0160 taken on 2026-11-30 as the first number after the highest
-- migration (0155) that no lane has reserved: 0156 to 0159 are Bhushan's second block). Correction to 0108.
--
-- The customer profile and collateral APIs (Bhushan, P1-02 and P1-03) accept fixed codes for constitution and property type
-- (CONSTITUTIONS and COLLATERAL_PROPERTY_TYPES in @dsa/contracts). The platform lists that 0108 seeded used other codes, so a picker
-- built on them would send values the API refuses. Owner decision 2026-11-30: the master data follows the API codes; the API is not
-- changed. This migration:
--   1. adds the API codes that were missing (constitutions PRIVATE_LIMITED and PUBLIC_LIMITED; property types RESIDENTIAL_FLAT and
--      COMMERCIAL), and gives INDUSTRIAL the API's meaning;
--   2. retires (is_active false, never deleted) the 0108 codes the API does not accept, so no picker offers them and any old reference
--      still has its label.
-- Only rows that 0108 itself inserted and nobody has edited since are changed (created_by SYSTEM:migration, lock_version 1).
-- Idempotent: a second run changes nothing.

SET search_path = app, extensions, public;

-- 1. The API codes ---------------------------------------------------------------------------------------------------------------------
INSERT INTO master_data_item (dataset, code, label, is_active, metadata, created_by) VALUES
  ('constitutions',  'PRIVATE_LIMITED',  'Private limited company', true, '{}'::jsonb,                          'SYSTEM:migration'),
  ('constitutions',  'PUBLIC_LIMITED',   'Public limited company',  true, '{}'::jsonb,                          'SYSTEM:migration'),
  ('property_types', 'RESIDENTIAL_FLAT', 'Residential flat',        true, '{"category":"RESIDENTIAL"}'::jsonb,  'SYSTEM:migration'),
  ('property_types', 'COMMERCIAL',       'Commercial property',     true, '{"category":"COMMERCIAL"}'::jsonb,   'SYSTEM:migration')
ON CONFLICT (dataset, code) DO NOTHING;

UPDATE master_data_item SET label = 'Industrial property'
 WHERE dataset = 'property_types' AND code = 'INDUSTRIAL' AND label = 'Industrial shed or unit'
   AND created_by = 'SYSTEM:migration' AND lock_version = 1;

-- 2. Retire the codes the API does not accept --------------------------------------------------------------------------------------
UPDATE master_data_item SET is_active = false
 WHERE is_active AND created_by = 'SYSTEM:migration' AND lock_version = 1
   AND ((dataset = 'constitutions'  AND code IN ('PRIVATE_LTD', 'PUBLIC_LTD', 'OPC', 'SOCIETY'))
     OR (dataset = 'property_types' AND code IN ('FLAT', 'INDEPENDENT_HOUSE', 'ROW_HOUSE', 'SHOP', 'OFFICE', 'COMMERCIAL_PLOT',
                                                 'WAREHOUSE', 'MIXED_USE')));
