-- Rollback migration 0108 (P4-06). Refuses while any tenant override exists, so no tenant's choice is lost silently.
-- Drops the override and version tables, the version triggers and function, and the two indexes. The four platform lists it added are
-- removed only where nothing was changed after the migration (created_by SYSTEM:migration and lock_version 1).
-- The pincode and IFSC rows loaded by tools/masters are not touched.
BEGIN;
SET search_path = app, extensions, public;
DO $$
BEGIN
  IF to_regclass('app.tenant_master_override') IS NOT NULL AND EXISTS (SELECT 1 FROM app.tenant_master_override) THEN
    RAISE EXCEPTION 'Rollback 0108 refused: tenant_master_override holds rows';
  END IF;
END $$;
DROP TRIGGER IF EXISTS master_data_item_version_ins ON master_data_item;
DROP TRIGGER IF EXISTS master_data_item_version_upd ON master_data_item;
DROP FUNCTION IF EXISTS bump_master_dataset_version();
DROP TABLE IF EXISTS master_dataset_version;
DROP TABLE IF EXISTS tenant_master_override;
DROP INDEX IF EXISTS master_data_item_code_prefix;
DROP INDEX IF EXISTS master_data_item_label_prefix;
DELETE FROM master_data_item
 WHERE dataset IN ('industries', 'constitutions', 'end_uses', 'property_types')
   AND created_by = 'SYSTEM:migration' AND lock_version = 1;
COMMIT;
