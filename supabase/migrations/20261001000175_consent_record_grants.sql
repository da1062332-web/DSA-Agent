-- Migration 0175: who may record a customer's consent. Owner: Vaibhav (number taken 2026-12-08, the next after 0174). Owner decision
-- 2026-12-08 (Step 6 of the RBI readiness plan, DEF-26 follow-up): the DSA owner, loan operations and the branch manager record consents,
-- as the relationship manager and the tenant administrator already do.
--
-- Why: a verification check (PAN, bank, bureau) needs an ACTIVE VERIFICATION_CHECK consent of the customer. Loan operations runs the
-- checks and the owner oversees them, but neither held consent.record, so the check stopped at "no consent" until an RM recorded it. The
-- branch manager has it in the demo seed (LEAD_WORK) but not necessarily in tenants made before; this makes the two agree. Loan
-- operations also gets customer.read: recording a consent checks that the customer is visible to the caller (within its branches).
--
-- Additive: adds role_permission rows only, in every non-platform tenant; removes nothing. Re-runnable (ON CONFLICT DO NOTHING). The same
-- pairs are ROLE_GRANTS_M175 in seeds/demo/platform.ts (TEST-PERM-M175). Take the snapshot dsa_backup.role_permission_pre_m175 first.
INSERT INTO app.role_permission (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, w.permission_code
  FROM app.role r
  JOIN app.tenant t ON t.id = r.tenant_id AND t.tenant_type <> 'PLATFORM'
  JOIN (VALUES
    ('ROLE-ORG-OWNER', 'consent.record'),
    ('ROLE-LOAN-OPS', 'consent.record'),
    ('ROLE-LOAN-OPS', 'customer.read'),
    ('ROLE-BRANCH-MGR', 'consent.record')
  ) AS w(role_code, permission_code) ON w.role_code = r.code
ON CONFLICT DO NOTHING;
