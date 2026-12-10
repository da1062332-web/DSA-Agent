-- Rollback of 20261001000186_platform_resend_owner_invitation.sql: drops the two functions. No data is touched.
DROP FUNCTION IF EXISTS app.platform_refresh_owner_invitation(text, text, text, text, timestamptz, text);
DROP FUNCTION IF EXISTS app.platform_owner_for_invitation(text);
