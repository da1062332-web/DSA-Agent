-- Roll back migration 0123 (P4-04 product variants). Owner: Dipanshu.
-- Run as the migration owner. One transaction: everything goes or nothing does.
-- DATA LOSS: drops every balance-transfer detail and insurance line, and the variant and top-up link of every application (all files
-- read as fresh loans again). Before running it on hosted, snapshot them:
--   CREATE TABLE dsa_backup.application_transfer_detail_pre_rb123 AS TABLE app.application_transfer_detail;
--   CREATE TABLE dsa_backup.application_insurance_line_pre_rb123 AS TABLE app.application_insurance_line;
--   CREATE TABLE dsa_backup.loan_application_variant_pre_rb123 AS
--     SELECT id, tenant_id, product_variant, top_up_of_application_id FROM app.loan_application WHERE product_variant <> 'FRESH';
-- No permission was added, so none is removed.
BEGIN;
SET search_path = app, extensions, public;

DROP TABLE IF EXISTS app.application_insurance_line;
DROP TABLE IF EXISTS app.application_transfer_detail;
DROP INDEX IF EXISTS app.loan_application_top_up_idx;
ALTER TABLE app.loan_application DROP CONSTRAINT IF EXISTS loan_application_top_up_fkey;
ALTER TABLE app.loan_application DROP CONSTRAINT IF EXISTS loan_application_top_up_check;
ALTER TABLE app.loan_application DROP CONSTRAINT IF EXISTS loan_application_product_variant_check;
ALTER TABLE app.loan_application DROP COLUMN IF EXISTS top_up_of_application_id;
ALTER TABLE app.loan_application DROP COLUMN IF EXISTS product_variant;

COMMIT;
