-- Rollback migration 0160 (P4-06). Puts the 0108 lists back: re-activates the retired 0108 codes, restores the INDUSTRIAL label and
-- removes the four codes 0160 added, but only where nobody has edited them since (created_by SYSTEM:migration, lock_version 1) and no
-- tenant override refers to them.
BEGIN;
SET search_path = app, extensions, public;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.tenant_master_override
              WHERE (dataset, code) IN (('constitutions', 'PRIVATE_LIMITED'), ('constitutions', 'PUBLIC_LIMITED'),
                                        ('property_types', 'RESIDENTIAL_FLAT'), ('property_types', 'COMMERCIAL'))) THEN
    RAISE EXCEPTION 'Rollback 0160 refused: a tenant override refers to a code 0160 added';
  END IF;
END $$;
UPDATE master_data_item SET is_active = true
 WHERE NOT is_active AND created_by = 'SYSTEM:migration' AND lock_version = 1
   AND ((dataset = 'constitutions'  AND code IN ('PRIVATE_LTD', 'PUBLIC_LTD', 'OPC', 'SOCIETY'))
     OR (dataset = 'property_types' AND code IN ('FLAT', 'INDEPENDENT_HOUSE', 'ROW_HOUSE', 'SHOP', 'OFFICE', 'COMMERCIAL_PLOT',
                                                 'WAREHOUSE', 'MIXED_USE')));
UPDATE master_data_item SET label = 'Industrial shed or unit'
 WHERE dataset = 'property_types' AND code = 'INDUSTRIAL' AND label = 'Industrial property' AND created_by = 'SYSTEM:migration';
DELETE FROM master_data_item
 WHERE created_by = 'SYSTEM:migration' AND lock_version = 1
   AND (dataset, code) IN (('constitutions', 'PRIVATE_LIMITED'), ('constitutions', 'PUBLIC_LIMITED'),
                           ('property_types', 'RESIDENTIAL_FLAT'), ('property_types', 'COMMERCIAL'));
COMMIT;
