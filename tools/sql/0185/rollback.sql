-- Rollback of 20261001000185_platform_bind_owner_account.sql: drops the function. No data is touched.
DROP FUNCTION IF EXISTS app.platform_bind_owner_account(text, text, text, timestamptz, text);
