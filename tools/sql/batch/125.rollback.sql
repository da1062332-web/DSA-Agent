-- Roll back migration 0125 (P3-02 mobile PWA web push). Owner: Dipanshu.
-- Run as the migration owner. One transaction: everything goes or nothing does.
-- DATA LOSS: drops every push subscription (users must turn push on again) and the delivery log. Before running it on hosted:
--   CREATE TABLE dsa_backup.push_subscription_pre_rb125 AS TABLE app.push_subscription;
--   CREATE TABLE dsa_backup.push_delivery_pre_rb125 AS TABLE app.push_delivery;
-- No permission was added, so none is removed.
BEGIN;
SET search_path = app, extensions, public;

DROP TABLE IF EXISTS app.push_delivery;
DROP TABLE IF EXISTS app.push_subscription;

COMMIT;
