// packages/contracts/src/permissions.ts — owner: Dev 1 — frozen at Gate 1
// MVP permission codes (Contracts §8, Doc 03 §5.6). Role grants are seeded by migration M-001.

// Sub-permissions (additive; migration M-098). Each one splits a coarse code that gated several features that the Notion Roles page
// gives to different roles, or gives a screen its own visibility, or separates a write that hid behind a read. The legacy parent of
// each is in permission-groups.ts (LEGACY_PARENTS); codes are immutable once released (FR-ACL-001), so the parents stay.
export const SUB_PERMISSION_CODES = [
  // Origination
  'lender_case.read',
  'sanction.read',
  'disbursement.read',
  'eligibility.read',
  // Administration and configuration (slices of config.manage)
  'org.manage',
  'team.manage',
  'settings.manage',
  'message_template.manage',
  // Users and access (slices of user.manage / role.manage)
  'user.read',
  'user.invite',
  'user.offboard',
  'role.read',
  // CRM
  'activity.read',
  'complaint.read',
  'attendance.read',
  // Finance (finance.view split per screen; payout.record_payment split by action)
  'commission.view',
  'payout.view',
  'reconciliation.view',
  'invoice.view',
  'payout.disburse',
  // Connectors (slices of connector.manage)
  'connector.bank_account_manage',
  'connector.agreement_manage',
  'connector.portal_user_manage',
  // Reporting (report.read split)
  'performance.read',
  'target.read',
  // Audit, security, privacy
  'audit.seal',
  'privacy.read',
  // Integrations and data
  'import.read',
] as const;

export type SubPermissionCode = (typeof SUB_PERMISSION_CODES)[number];

export const PERMISSION_CODES = [
  'lead.read',
  'lead.create',
  'lead.update',
  'lead.qualify',
  'lead.assign',
  'lead.reopen',
  'customer.read',
  'customer.create',
  'customer.update',
  'customer.reveal_sensitive',
  'consent.record',
  'activity.create',
  'activity.update',
  'task.read',
  'task.create',
  'task.update',
  'application.read',
  'application.create',
  'application.update',
  'application.cancel',
  'application.review',
  'eligibility.override',
  'document.review',
  'lender_case.submit',
  'lender_case.update_status',
  'rule.author',
  'rule.simulate',
  'rule.approve',
  'rule.publish',
  'rule.suspend',
  'audit.read',
  'audit.export_evidence',
  'config.manage',
  'user.manage',
  'role.manage',
  'sanction.record',
  'disbursement.record',
  'disbursement.verify',
  'disbursement.exception_approve',
  'message.send',
  'lender.read',
  'lender.manage',
  'product.read',
  'product.manage',
  'commission.plan.edit',
  'commission.plan.approve',
  'commission.calculate',
  'finance.view',
  'finance.period_close',
  'finance.reconcile',
  'finance.dispute',
  'adjustment.create',
  'adjustment.approve',
  'payout.request',
  'payout.approve',
  'payout.record_payment',
  'complaint.create',
  'complaint.manage',
  'document.upload',
  'share.create',
  'verification.perform',
  'verification.read',
  'verification.create',
  'verification.update',
  'verification.complete',
  'connector.manage',
  'connector.read',
  // Added 2026-12-08 (additive, Contracts §15; owner decision 2026-12-08, migration 0170). Widens connector.read from "the connectors I own" to every
  // connector of the tenant, read-only (contact details masked, no bank accounts). The holder also holds connector.read, which opens the screens.
  'connector.read_all',
  // Added 2026-12-08 (additive, Contracts §15; task F-09, migration 0172). The DSA owner's own switch for the partner portal and each of its
  // sections, and the approval of a partner who signed up from an invite link. Both are held by the DSA owner role only.
  'partner_portal.manage',
  'partner_signup.approve',
  // Added 2026-12-08 (additive, Contracts §15; task F-04, migration 0180). Staff incentives: read the plans and runs in scope, set up plans and
  // prepare, adjust or cancel a month, and approve a month someone else prepared (the DSA owner only).
  'incentive.read',
  'incentive.manage',
  'incentive.approve',
  // Added 2026-12-10 (additive, Contracts §15; migration 0187): the sidebar's My incentives. Every role but the DSA owner holds it when this lands.
  'incentive.own',
  'connector.bank_change_approve',
  'connector.attribution_change',
  'connector.dispute_resolve',
  'automation.read',
  'automation.author',
  'automation.approve',
  'automation.execute',
  'automation.operator',
  'api.read',
  'api.manage',
  'partner.lead_ingest',
  'partner.application_read',
  'webhook.manage',
  'target.manage',
  'report.read',
  'report.manage',
  'report.schedule',
  'import.run',
  // F-02 (M-149): undoing an import of a DSA's existing data. The DSA owner only.
  'import.undo',
  'export.run',
  'platform.console',
  'platform.flags',
  'platform.master_data',
  'platform.jobs',
  'platform.support_access',
  'platform.release',
  'platform.users',
  'platform.tenant.create',
  'platform.tenant.suspend',
  'platform.tenant.offboard',
  'platform.tenant.entitlements',
  'integration.read',
  'integration.manage',
  'attendance.manage',
  'invoice.manage',
  // Added 2026-10-19 (additive; migration M-070): codes the DSA module pages name for endpoints built since.
  'document.view',
  'document.download',
  'document.waive',
  'privacy.manage',
  'lead.merge',
  'lead.archive',
  'application.assign',
  'application.close',
  'application.withdraw',
  'application.reopen',
  // Added 2026-12-05 (additive; migration M-181, TC-WF3-010): a hold on an application is a manager action.
  'application.hold',
  'task.assign',
  'integration.dlq_manage',
  'automation.manage',
  'automation.operate',
  'decision.evaluate',
  // Added 2026-11-02 (additive; migration M-098): the sub-permissions above.
  ...SUB_PERMISSION_CODES,
  // Added 2026-11-26 (additive; migration M-120, P1-04 lender policy grid and matching, owner Dipanshu).
  'lender_policy.read',
  'lender_policy.manage',
  'lender_match.run',
  // Added 2026-11-28 (additive; migration M-106, P4-15 bank-statement analysis, owner Vaibhav).
  'bank_analysis.run',
  'bank_analysis.read',
  // Added 2026-11-28 (additive; migration M-130, P1-05 credit-bureau soft pull, owner Prathamesh).
  'credit_report.pull',
  'credit_report.read',
  // Added 2026-12-01 (additive; migration M-136, P4-16 fraud and risk check, owner Prathamesh).
  'fraud.read',
  'fraud.override',
  // Added 2026-12-02 (additive; migration M-124, P4-12 internal support desk, owner Dipanshu).
  'support_ticket.create',
  'support_ticket.manage',
  // Added 2026-12-04 (additive; migration M-117, P4-14 telephony dialler, owner Bhushan).
  'telephony.call',
  'call_recording.read',
  // Added 2026-12-14 (additive; migration M-194, calling lists, owner Bhushan).
  'calling_list.manage',
  'calling_list.work',
] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];
