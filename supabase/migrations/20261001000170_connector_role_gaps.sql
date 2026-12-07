-- Migration 0170: connector access for the roles that work with partners but could not open Connectors. Owner: Bhushan (number taken
-- 2026-12-08, the next after 0169). Owner decisions 2026-12-08, from the connector flow review (docs/CONNECTOR_COMPREHENSIVE_AUDIT.md):
--   * Relationship manager: connector.read. The RM is the relationship owner of connectors yet had no connector permission. The visibility
--     rule (connector-service.ts) shows a connector.read holder only the connectors it owns, with mobile and e-mail masked.
--   * Finance executive: connector.read and connector.bank_change_approve. Finance pays partners, and a payout now needs an approved bank
--     account (AUD-P1-02), so finance sees every partner's masked bank accounts and approves an account that someone else added. The
--     separation-of-duties check stays: nobody approves an account they added. The owner is no longer the only approver.
--   * Compliance officer: connector.read and the new connector.read_all, which widens connector.read to every connector of the tenant,
--     read-only (contact details masked; no bank accounts, agreements or changes).
-- Tenant administrator and Branch manager keep adding accounts and never approve (no change).
--
-- Additive and idempotent: one new row in the permission catalogue and role_permission rows in every non-platform tenant; nothing is
-- removed. The same pairs are ROLE_GRANTS_M170 in seeds/demo/platform.ts (TEST-PERM-M170).
SET search_path = app, extensions, public;

INSERT INTO app.permission (code, description, introduced_in) VALUES
  ('connector.read_all', 'View every connector of the tenant, read-only (widens connector.read; contact details masked, no bank accounts)', 'M-170')
ON CONFLICT DO NOTHING;

INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, w.permission_code
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN (VALUES
    ('ROLE-RM', 'connector.read'),
    ('ROLE-FINANCE-EXEC', 'connector.read'),
    ('ROLE-FINANCE-EXEC', 'connector.bank_change_approve'),
    ('ROLE-COMPLIANCE', 'connector.read'),
    ('ROLE-COMPLIANCE', 'connector.read_all')
  ) AS w(role_code, permission_code) ON w.role_code = r.code
ON CONFLICT DO NOTHING;
