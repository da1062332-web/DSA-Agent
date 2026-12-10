-- Rollback of 20261001000189: drops the function. Roles already created by it stay (delete them in Access control if wanted).
DROP FUNCTION IF EXISTS app.platform_apply_role_preset(text, text, text);
