-- Migration 0167: export.run for the DSA owner, the tenant administrator and finance. Owner: Bhushan (number taken 2026-12-05, the next
-- after 0166, which Vaibhav took at the same time). Owner decision 2026-12-05: these three roles.
--
-- export.run gates the Data Exports tab (Generate Export File), the MIS extract, invoice exports and the TDS register download (F-01).
-- M-032 and M-056 granted it only to the roles of the tenants that existed when they ran, and the demo seed that provisions later tenants
-- never had it, so on the hosted project no role held it and the Data Exports tab had no button (found in the UI test of 2026-12-05).
--
-- Additive: adds role_permission rows only, in every non-platform tenant; removes nothing. Re-runnable (ON CONFLICT DO NOTHING). The same
-- pairs are ROLE_GRANTS_M167 in seeds/demo/platform.ts (TEST-PERM-M167).
INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, w.permission_code
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN (VALUES
    ('ROLE-ORG-OWNER', 'export.run'),
    ('ROLE-TENANT-ADMIN', 'export.run'),
    ('ROLE-FINANCE-EXEC', 'export.run')
  ) AS w(role_code, permission_code) ON w.role_code = r.code
ON CONFLICT DO NOTHING;
