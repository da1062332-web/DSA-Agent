-- Migration: 20261001000189_platform_small_dsa_role_preset.sql
-- Owner: Dev 1 (platform). Create tenant gets a "Small DSA" starter: a new tenant is made with the Owner role only, so a small DSA (one location, a few
--   agents) had to build every staff role by hand from 160+ permissions. This adds app.platform_apply_role_preset(tenant, preset, actor), called by
--   POST /platform/v1/tenants in the same transaction as the tenant, which for the SMALL_DSA preset creates four staff roles beside the Owner:
--   Relationship manager, Telecaller, Loan operations and Finance executive. Each holds the qloax template's permissions plus the day-to-day ones a
--   small team has no branch or team manager for (lead assign/merge/archive/reopen, task assign, application assign/reopen, complaint manage,
--   payout record and disburse, report schedule, reads of lenders, products, targets and reports). The same lists were applied by hand to the
--   aditya-finserv tenant on 2026-12-10. Left to the Owner alone: user, role and organisation management, audit sealing, rules, API keys, webhooks,
--   automations and the approval and override permissions. No platform.* code is ever granted. OWNER_ONLY changes nothing.
--   SECURITY DEFINER, platform realm only (42501 otherwise), executable by dsa_app only. It also takes incentive.own back from the new tenant's Owner (provisioning grants the Owner the whole catalogue). A role code the tenant already has
--   is left alone, so a re-run adds nothing. Additive. Verify: tools/sql/0189/verify.sql. Rollback: tools/sql/0189/rollback.sql.

SET search_path = app, extensions, public;

CREATE OR REPLACE FUNCTION app.platform_apply_role_preset(p_tenant_id text, p_preset text, p_actor text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
DECLARE
  v_made integer := 0;
  r record;
  v_role_id text;
BEGIN
  PERFORM platform_require_realm();
  IF p_preset NOT IN ('OWNER_ONLY', 'SMALL_DSA') THEN
    RAISE EXCEPTION 'Unknown role preset.' USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenant WHERE id = p_tenant_id AND tenant_type <> 'PLATFORM') THEN
    RAISE EXCEPTION 'Tenant not found.' USING ERRCODE = 'P0001', HINT = 'INVALID_STATE';
  END IF;
  -- The Owner is paid no staff incentive, so My incentives is not theirs (M-187). The provisioning function gives the Owner every tenant
  -- permission in the catalogue, which now includes incentive.own; take it back for both presets.
  DELETE FROM role_permission rp USING role ro
   WHERE rp.role_id = ro.id AND ro.tenant_id = p_tenant_id AND ro.code = 'ROLE-ORG-OWNER' AND rp.permission_code = 'incentive.own';
  IF p_preset = 'OWNER_ONLY' THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
    ('ROLE-RM', 'Relationship manager', ARRAY[
      'activity.create', 'activity.read', 'application.cancel', 'application.create',
      'application.read', 'application.reopen', 'application.update', 'application.withdraw',
      'bank_analysis.read', 'call_recording.read', 'complaint.create', 'complaint.read',
      'connector.read', 'consent.record', 'credit_report.read', 'customer.create',
      'customer.read', 'customer.update', 'document.download', 'document.upload',
      'document.view', 'eligibility.read', 'incentive.own', 'lead.archive',
      'lead.assign', 'lead.create', 'lead.merge', 'lead.qualify',
      'lead.read', 'lead.reopen', 'lead.update', 'lender_match.run',
      'lender_policy.read', 'lender.read', 'message.send', 'performance.read',
      'product.read', 'report.read', 'share.create', 'support_ticket.create',
      'target.read', 'task.assign', 'task.create', 'task.read',
      'task.update', 'telephony.call'
    ]::text[]),
    ('ROLE-SALES-EXEC', 'Telecaller', ARRAY[
      'activity.create', 'activity.read', 'activity.update', 'complaint.create',
      'complaint.read', 'consent.record', 'incentive.own', 'lead.create',
      'lead.read', 'lead.update', 'message.send', 'support_ticket.create',
      'task.read', 'task.update', 'telephony.call'
    ]::text[]),
    ('ROLE-LOAN-OPS', 'Loan operations', ARRAY[
      'application.assign', 'application.close', 'application.read', 'application.reopen',
      'application.review', 'application.update', 'application.withdraw', 'attendance.read',
      'bank_analysis.read', 'bank_analysis.run', 'complaint.manage', 'consent.record',
      'credit_report.pull', 'credit_report.read', 'customer.read', 'customer.reveal_sensitive',
      'customer.update', 'disbursement.read', 'disbursement.record', 'disbursement.verify',
      'document.download', 'document.review', 'document.upload', 'document.view',
      'document.waive', 'fraud.read', 'incentive.own', 'lender_case.read',
      'lender_case.submit', 'lender_case.update_status', 'lender_match.run', 'lender_policy.read',
      'lender.read', 'message.send', 'product.read', 'report.read',
      'sanction.read', 'sanction.record', 'support_ticket.create', 'task.read',
      'task.update', 'verification.complete', 'verification.create', 'verification.perform',
      'verification.read', 'verification.update'
    ]::text[]),
    ('ROLE-FINANCE-EXEC', 'Finance executive', ARRAY[
      'adjustment.create', 'commission.calculate', 'commission.plan.edit', 'commission.view',
      'connector.bank_change_approve', 'connector.read', 'disbursement.read', 'disbursement.verify',
      'export.run', 'finance.dispute', 'finance.period_close', 'finance.reconcile',
      'finance.view', 'incentive.manage', 'incentive.own', 'incentive.read',
      'invoice.manage', 'invoice.view', 'ledger.view', 'payout.disburse',
      'payout.record_payment', 'payout.request', 'payout.view', 'performance.read',
      'reconciliation.view', 'report.read', 'report.schedule', 'support_ticket.create'
    ]::text[])
    ) AS t(code, name, perms)
  LOOP
    IF EXISTS (SELECT 1 FROM role WHERE tenant_id = p_tenant_id AND code = r.code) THEN
      CONTINUE;
    END IF;
    v_role_id := 'role_' || new_ulid();
    INSERT INTO role (id, tenant_id, code, name, is_template, version, created_by)
    VALUES (v_role_id, p_tenant_id, r.code, r.name, false, 1, p_actor);
    INSERT INTO role_permission (tenant_id, role_id, permission_code)
    SELECT p_tenant_id, v_role_id, pm.code
      FROM permission pm
     WHERE pm.code = ANY (r.perms) AND pm.code NOT LIKE 'platform.%';
    v_made := v_made + 1;
  END LOOP;
  RETURN v_made;
END $$;

REVOKE ALL ON FUNCTION app.platform_apply_role_preset(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_apply_role_preset(text, text, text) TO dsa_app;
