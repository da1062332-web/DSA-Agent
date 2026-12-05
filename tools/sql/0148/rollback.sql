-- Rollback migration 0148 (tax on partner payouts, F-01).
--
-- DESTRUCTIVE. payout_tax_line is the only record of the TDS deducted from each partner payment, which the DSA has
-- to deposit and report every quarter, and connector_tax_profile holds each partner's lower-deduction certificate.
-- Neither exists anywhere else. The guard refuses while either table holds a row, so a rollback can only undo an
-- apply nobody has used yet. Export the TDS register for every quarter first if a real rollback is ever needed.
--
-- The four finance.* setting rows the migration seeded are removed only where they still hold the seeded value and
-- were never edited (lock_version 1, created by the migration); a value a tenant changed is kept.
SET search_path = app, extensions, public;

DO $$
DECLARE
  lines_held bigint := 0;
  profiles_held bigint := 0;
BEGIN
  IF to_regclass('app.payout_tax_line') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM payout_tax_line' INTO lines_held;
  END IF;
  IF to_regclass('app.connector_tax_profile') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM connector_tax_profile' INTO profiles_held;
  END IF;
  IF lines_held > 0 OR profiles_held > 0 THEN
    RAISE EXCEPTION
      'Refusing to roll back 0148: % payout tax line(s) and % partner tax profile(s) would be destroyed, and they are the only record of TDS deducted. Export the TDS register first.',
      lines_held, profiles_held;
  END IF;
END $$;

DROP TABLE IF EXISTS payout_tax_line;
DROP TABLE IF EXISTS connector_tax_profile;

DELETE FROM setting
 WHERE scope_type = 'TENANT'
   AND key IN ('finance.tdsRateBps', 'finance.tdsThresholdRupees', 'finance.tdsNoPanRateBps', 'finance.partnerGstRateBps')
   AND created_by = 'system:migration-0148'
   AND lock_version = 1;
