-- Rollback migration 0172. Refuses while any compliance record exists: they are the record of what each connector signed and holds,
-- and dropping the table would lose them. After a rollback the API's activation check cannot find an undertaking, so no connector can
-- be activated until the code is rolled back too.
SET search_path = app, extensions, public;

DO $$
DECLARE
  held bigint := 0;
BEGIN
  IF to_regclass('app.connector_compliance_record') IS NOT NULL THEN
    SELECT count(*) INTO held FROM connector_compliance_record;
  END IF;
  IF held > 0 THEN
    RAISE EXCEPTION 'Refusing to roll back 0172: % connector compliance record(s) exist.', held;
  END IF;
END $$;

DROP TABLE IF EXISTS connector_compliance_record;
-- Rollback migration 0172. Drops the three partner tables and the two permissions. Refuses when a partner invite or sign-up exists, because
-- those tables are the only place they live: take a copy (pg_dump of app.partner_invite and app.partner_signup) and clear the rows
-- deliberately first. The setting rows are dropped with their table: every tenant then reads as it would with no row, which is the portal OFF,
-- so snapshot app.partner_portal_setting first if the portal is to be put back as it was. A connector created from an approved sign-up is an
-- ordinary connector and is not touched.
SET search_path = app, extensions, public;

DO $$
BEGIN
  IF (to_regclass('app.partner_invite') IS NOT NULL AND EXISTS (SELECT 1 FROM app.partner_invite))
     OR (to_regclass('app.partner_signup') IS NOT NULL AND EXISTS (SELECT 1 FROM app.partner_signup)) THEN
    RAISE EXCEPTION 'Refusing to roll back 0172: app.partner_invite or app.partner_signup holds rows. Copy them out and delete them first.';
  END IF;
END $$;

DELETE FROM app.role_permission WHERE permission_code IN ('partner_portal.manage', 'partner_signup.approve');
DELETE FROM app.permission WHERE code IN ('partner_portal.manage', 'partner_signup.approve');

DROP FUNCTION IF EXISTS app.resolve_partner_invite(text);
DROP TABLE IF EXISTS app.partner_signup;
DROP TABLE IF EXISTS app.partner_invite;
DROP TABLE IF EXISTS app.partner_portal_setting;
