-- Roll back migration 0184 (platform_active_users and platform.users). WRITES. Run inside the one-transaction wrapper.
-- Drops the function and the one grant, then the catalogue row. No table or data is touched. Idempotent.
-- Caution: with this gone the Platform Console Users tab answers an error, so roll back only if the route is also reverted.
BEGIN;
SET search_path = app, extensions, public;

DROP FUNCTION IF EXISTS app.platform_active_users(text, text, integer, integer);
DELETE FROM app.role_permission WHERE permission_code = 'platform.users';
DELETE FROM app.permission WHERE code = 'platform.users';

COMMIT;
