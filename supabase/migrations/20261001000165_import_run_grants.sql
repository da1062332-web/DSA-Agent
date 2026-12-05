-- Migration 0165: import.run for the DSA owner and the tenant administrator (F-02 follow-up). Owner: Bhushan (imports lane); number
-- taken 2026-12-05, the first after the highest, 0164, that no lane reserved. Owner decision 2026-12-05: these two roles, nobody else.
--
-- The four F-02 targets (partners, applications, lender cases, opening balances) require import.run. M-033 granted it only to the roles
-- of the tenants that existed when it ran, and the demo seed that provisions later tenants never had it, so on the hosted project no role
-- held it and nobody, the DSA owner included, saw the "Existing data" tab. Undo (import.undo, M-149) stays the DSA owner's alone.
--
-- Additive: adds role_permission rows only, in every non-platform tenant; removes nothing. Re-runnable (ON CONFLICT DO NOTHING). The same
-- pairs are ROLE_GRANTS_M165 in seeds/demo/platform.ts (TEST-PERM-M165).
INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, w.permission_code
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN (VALUES
    ('ROLE-ORG-OWNER', 'import.run'),
    ('ROLE-TENANT-ADMIN', 'import.run')
  ) AS w(role_code, permission_code) ON w.role_code = r.code
ON CONFLICT DO NOTHING;
