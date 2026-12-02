-- Roll back migration 0124 (P4-12 internal support desk). Owner: Dipanshu.
-- Run as the migration owner. One transaction: everything goes or nothing does.
-- DATA LOSS: drops every support ticket and every SLA setting. Before running it on hosted, snapshot them:
--   CREATE TABLE dsa_backup.support_ticket_pre_rb124 AS TABLE app.support_ticket;
--   CREATE TABLE dsa_backup.support_sla_setting_pre_rb124 AS TABLE app.support_sla_setting;
-- Tasks the SLA job raised stay (they belong to the tasks module) and keep their text; audit rows stay (append-only).
-- The two permissions were new in M-124, so removing every grant of them removes exactly what the migration added.
BEGIN;
SET search_path = app, extensions, public;

DELETE FROM app.role_permission WHERE permission_code IN ('support_ticket.create', 'support_ticket.manage');

DROP TABLE IF EXISTS app.support_sla_setting;
DROP TABLE IF EXISTS app.support_ticket;

DELETE FROM app.permission
 WHERE code IN ('support_ticket.create', 'support_ticket.manage')
   AND introduced_in = 'M-124';

COMMIT;
