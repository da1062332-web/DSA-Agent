// Demo platform seed — owner: Dev 1 — TASK-103. Synthetic data only (ASM-4D-06).
// Two tenants with IDENTICAL natural keys (branch codes, team names, role codes, queue codes) so the isolation
// suite (TEST-SEC-001) can prove that the same key in another tenant is invisible. Emails differ only because
// Supabase Auth emails are global. Loaded by tools/provision-tenant.ts.
//
// MOD-ORG (DSA Notion, MODULE 2): TENANT-ADMIN and ORG-OWNER hold config.manage; BRANCH-MGR manages teams and
// membership in its branch (user.manage at BRANCH scope).
// TODO(TASK-104): confirm the rest of the role → permission map against Contracts §8 / Doc 03 §5.6 before Gate 1.
import { withSubPermissionBackfill } from '@dsa/contracts';

export type Scope = 'OWN' | 'TEAM' | 'BRANCH' | 'TENANT';

export interface RoleSeed {
  code: string;
  name: string;
  permissions: string[];
}

export interface UserSeed {
  handle: string; // local part of the email, unique per tenant
  displayName: string;
  branch: string; // branch code
  roles: { code: string; scope: Scope; branches?: string[] }[];
}

export interface TenantSeed {
  slug: string;
  legalName: string;
  organisation: { legalName: string; constitution: 'PVT_LTD' };
}

export const TENANTS: TenantSeed[] = [
  {
    slug: 'demo-alpha',
    legalName: 'Alpha Demo Finserv',
    organisation: { legalName: 'Alpha Demo Finserv Pvt Ltd', constitution: 'PVT_LTD' },
  },
  {
    slug: 'demo-beta',
    legalName: 'Beta Demo Loans',
    organisation: { legalName: 'Beta Demo Loans Pvt Ltd', constitution: 'PVT_LTD' },
  },
];

export const BRANCHES = [
  { code: 'MUM01', name: 'Mumbai Central', pincode: '400008' },
  { code: 'PUN01', name: 'Pune Camp', pincode: '411001' },
];

const LEAD_WORK = [
  'lead.read',
  'lead.create',
  'lead.update',
  'lead.qualify',
  'consent.record',
  'activity.create',
  'customer.read',
];
const TASK_WORK = ['task.read', 'task.create', 'task.update'];

const BASE_ROLES: RoleSeed[] = [
  {
    code: 'ROLE-ORG-OWNER',
    name: 'Owner',
    permissions: [
      'document.view',
      'document.download',
      'lead.merge',
      'lead.archive',
      'application.assign',
      'application.close',
      'application.withdraw',
      'application.reopen',
      'task.assign',
      'config.manage',
      'user.manage',
      'role.manage',
      'lead.read',
      'customer.read',
      'task.read',
      'application.read',
      'audit.read',
      'verification.read',
      'verification.perform',
      'integration.dlq_manage',
      'automation.manage',
      'automation.operate',
      'api.manage',
      'api.read',
      'integration.manage',
      'integration.read',
      'webhook.manage',
    ],
  },
  {
    code: 'ROLE-BRANCH-MGR',
    name: 'Branch manager',
    permissions: [
      'document.view',
      'document.download',
      'document.waive',
      'lead.merge',
      'lead.archive',
      'application.assign',
      'application.close',
      'application.withdraw',
      'application.reopen',
      'task.assign',
      ...LEAD_WORK,
      'lead.assign',
      ...TASK_WORK,
      'application.read',
      'application.review',
      'user.manage',
      'verification.read',
      'verification.perform',
    ],
  },
  {
    code: 'ROLE-TEAM-MGR',
    name: 'Team manager',
    permissions: [
      'application.assign',
      'application.withdraw',
      'application.reopen',
      'task.assign',
      ...LEAD_WORK,
      'lead.assign',
      ...TASK_WORK,
      'application.read',
    ],
  },
  {
    code: 'ROLE-RM',
    name: 'Relationship manager',
    permissions: [
      'document.view',
      'document.download',
      'application.withdraw',
      ...LEAD_WORK,
      ...TASK_WORK,
      'application.read',
      'application.create',
      'application.update',
      'application.cancel',
    ],
  },
  {
    code: 'ROLE-SALES-EXEC',
    name: 'Telecaller',
    permissions: [...LEAD_WORK, 'task.read', 'task.update'],
  },
  {
    code: 'ROLE-LOAN-OPS',
    name: 'Loan operations',
    permissions: [
      'document.view',
      'document.download',
      'document.waive',
      'application.close',
      'application.withdraw',
      'application.read',
      'application.update',
      'application.review',
      'document.review',
      'lender_case.submit',
      'lender_case.update_status',
      'task.read',
      'task.update',
      'verification.perform',
      'verification.read',
      'verification.create',
      'verification.update',
      'verification.complete',
    ],
  },
  {
    code: 'ROLE-COMPLIANCE',
    name: 'Compliance',
    permissions: [
      'lead.read',
      'customer.read',
      'application.read',
      'audit.read',
      'verification.read',
      'document.view',
      'privacy.manage',
    ],
  },
  {
    code: 'ROLE-POLICY-MGR',
    name: 'Lender policy manager',
    permissions: ['rule.author', 'rule.simulate', 'rule.approve', 'rule.publish', 'rule.suspend'],
  },
];

// What migration M-099 adds to the seeded template roles: permissions the Notion Roles page names for the role and the role did not hold.
// Additive; a test compares this list with the migration's rows. Roles the demo seed does not define (Finance Executive) are skipped.
export const ROLE_GRANT_FIXES: Record<string, string[]> = {
  'ROLE-TENANT-ADMIN': ['api.manage', 'api.read', 'integration.manage', 'integration.read', 'webhook.manage'],
  'ROLE-ORG-OWNER': ['user.read'],
  'ROLE-BRANCH-MGR': [
    'report.read',
    'target.manage',
    'application.update',
    'performance.read',
    'target.read',
  ],
  'ROLE-RM': ['document.upload', 'share.create'],
  'ROLE-SALES-EXEC': ['activity.update'],
  'ROLE-COMPLIANCE': ['report.read'],
  'ROLE-FINANCE-EXEC': ['payout.request', 'disbursement.verify', 'disbursement.read'],
};

// What migration M-104 removes from the template roles (task P0-07, role-based UI cleanup): grants that open screens the role's job does
// not use. A test (TEST-PERM-09) compares this list with the migration's rows. Roles the demo seed does not define are listed too, so the
// two stay identical; a code a seeded role does not hold is simply not there to remove.
// What migration M-120 (P1-04 lender policy grid and matching, owner Dipanshu) grants. Additive; a test compares this list with the
// migration's rows and with tools/sql/batch/120.verify.sql. Activating a policy also needs rule.approve (maker-checker, SOD-01), which
// the DSA owner gets here so the owner can approve a policy someone else drafted.
export const ROLE_GRANTS_M120: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['lender_policy.read', 'lender_policy.manage', 'lender_match.run', 'rule.approve'],
  'ROLE-POLICY-MGR': ['lender_policy.read', 'lender_policy.manage'],
  'ROLE-LOAN-OPS': ['lender_policy.read', 'lender_match.run'],
  'ROLE-BRANCH-MGR': ['lender_policy.read', 'lender_match.run'],
  'ROLE-RM': ['lender_policy.read', 'lender_match.run'],
};

// What migration M-106 (P4-15 bank-statement analysis, owner Vaibhav) grants. Additive; a test compares this list with the migration's rows
// and with tools/sql/batch/106.verify.sql.
export const ROLE_GRANTS_M106: Record<string, string[]> = {
  'ROLE-LOAN-OPS': ['bank_analysis.run'],
  'ROLE-ORG-OWNER': ['bank_analysis.run'],
  'ROLE-RM': ['bank_analysis.read'],
};

// What migration M-133 (P4-15, owner Vaibhav) adds: whoever can start a bank-statement analysis can read its result (owner decision
// 2026-11-30). Additive; a test compares this list with the migration's rows and with tools/sql/batch/133.verify.sql.
export const ROLE_GRANTS_M133: Record<string, string[]> = {
  'ROLE-LOAN-OPS': ['bank_analysis.read'],
  'ROLE-ORG-OWNER': ['bank_analysis.read'],
};

// What migration M-130 (P1-05 credit-bureau soft pull, owner Prathamesh) grants. Additive; a test compares this list with the migration's
// rows and with tools/sql/batch/130.verify.sql. Pulling a report needs credit_report.pull; reading the stored summaries needs credit_report.read.
export const ROLE_GRANTS_M130: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['credit_report.pull', 'credit_report.read'],
  'ROLE-LOAN-OPS': ['credit_report.pull', 'credit_report.read'],
  'ROLE-BRANCH-MGR': ['credit_report.read'],
  'ROLE-RM': ['credit_report.read'],
};

// What migration M-136 (P4-16 fraud and risk check, owner Prathamesh) grants. Additive; a test compares this list with the migration's rows and with
// tools/sql/0136/verify.sql. Seeing a check and the negative list needs fraud.read; overriding a HIGH result and keeping the negative list needs fraud.override.
export const ROLE_GRANTS_M136: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['fraud.read', 'fraud.override'],
  'ROLE-COMPLIANCE': ['fraud.read', 'fraud.override'],
  'ROLE-LOAN-OPS': ['fraud.read'],
};

// What migration M-124 (P4-12 internal support desk, owner Dipanshu) grants. Additive; a test compares this list with the migration's rows
// and with tools/sql/batch/124.verify.sql. Every staff role reports problems; the Tenant administrator and the DSA owner work them.
const SUPPORT_REPORTERS = [
  'ROLE-BRANCH-MGR',
  'ROLE-TEAM-MGR',
  'ROLE-RM',
  'ROLE-SALES-EXEC',
  'ROLE-LOAN-OPS',
  'ROLE-COMPLIANCE',
  'ROLE-POLICY-MGR',
  'ROLE-FINANCE-EXEC',
  'ROLE-FINANCE-APPROVER',
  'ROLE-AUDITOR',
] as const;
export const ROLE_GRANTS_M124: Record<string, string[]> = {
  'ROLE-TENANT-ADMIN': ['support_ticket.create', 'support_ticket.manage'],
  'ROLE-ORG-OWNER': ['support_ticket.create', 'support_ticket.manage'],
  ...Object.fromEntries(SUPPORT_REPORTERS.map((role) => [role, ['support_ticket.create']])),
};

// What migration M-139 (manual test report 2026-12-02, owner Prathamesh) grants. Additive; a test compares this list with the migration's rows
// and with tools/sql/0139/verify.sql. M-034 and M-085 granted these only to the roles of the tenants that existed when they ran (and partly to role
// codes nobody creates), and this seed never had them, so a tenant provisioned from it could not open complaints or reopen a lead.
export const ROLE_GRANTS_M139: Record<string, string[]> = {
  'ROLE-TENANT-ADMIN': ['complaint.create', 'complaint.read', 'complaint.manage'],
  'ROLE-ORG-OWNER': ['complaint.create', 'complaint.read', 'complaint.manage', 'lead.reopen'],
  'ROLE-BRANCH-MGR': ['complaint.create', 'complaint.read', 'complaint.manage', 'lead.reopen'],
  'ROLE-TEAM-MGR': ['complaint.create', 'complaint.read', 'complaint.manage', 'lead.reopen'],
  'ROLE-COMPLIANCE': ['complaint.create', 'complaint.read', 'complaint.manage'],
  'ROLE-RM': ['complaint.create', 'complaint.read'],
  'ROLE-SALES-EXEC': ['complaint.create', 'complaint.read'],
};

// What migration M-149 (F-02 import of a DSA's existing data) grants. Additive; tools/rehearsal-0149.spec.ts checks the migration grants it
// to this role alone. Undoing an import of existing data is the DSA owner's decision.
export const ROLE_GRANTS_M149: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['import.undo'],
};

// What migration M-165 (F-02 follow-up, owner decision 2026-12-05) grants: import.run, which the four F-02 targets require. M-033 granted it
// only to the roles of the tenants that existed when it ran, and this seed never had it, so no role of a later tenant could import existing
// data. The owner chose the DSA owner and the tenant administrator; undo (import.undo) stays the owner's. TEST-PERM-M165 compares this list
// with the migration, verify and rollback.
export const ROLE_GRANTS_M165: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['import.run'],
  'ROLE-TENANT-ADMIN': ['import.run'],
};

// What migration M-167 (owner decision 2026-12-05) grants: export.run, which the Data Exports tab, the MIS extract, invoice exports and the
// TDS register download require. M-032 and M-056 granted it only to the roles of the tenants that existed when they ran, and this seed never
// had it, so no role of a later tenant could export. The owner chose the DSA owner, the tenant administrator and finance. TEST-PERM-M167
// compares this list with the migration, verify and rollback.
export const ROLE_GRANTS_M167: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['export.run'],
  'ROLE-TENANT-ADMIN': ['export.run'],
  'ROLE-FINANCE-EXEC': ['export.run'],
};

// What migration M-170 (owner decision 2026-12-08, connector flow review) grants: connector access for the roles that work with partners.
// The relationship manager reads the connectors it owns (connector.read; the visibility rule limits it to those), finance reads partners and
// approves bank accounts that someone else added (connector.read + connector.bank_change_approve), and compliance reviews every partner
// read-only (connector.read + the new connector.read_all). TEST-PERM-M170 compares this list with the migration, verify and rollback.
export const ROLE_GRANTS_M170: Record<string, string[]> = {
  'ROLE-RM': ['connector.read'],
  'ROLE-FINANCE-EXEC': ['connector.read', 'connector.bank_change_approve'],
  'ROLE-COMPLIANCE': ['connector.read', 'connector.read_all'],
};

// What migration M-172 (task F-09) grants: the DSA owner's switch for the partner portal and the approval of partner sign-ups. Nobody else
// holds them; invites use connector.manage, which the owner and the branch manager already hold. TEST-PERM-M172 compares this list with the
// migration, verify and rollback.
export const ROLE_GRANTS_M172: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['partner_portal.manage', 'partner_signup.approve'],
};

// What migration M-175 (owner decision 2026-12-08, Step 6 of the RBI readiness plan) grants: the owner, loan operations and the branch
// manager record a customer's consent (a verification check needs one), and loan operations reads the customer it records it for.
// TEST-PERM-M175 compares this list with the migration, verify and rollback.
export const ROLE_GRANTS_M175: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['consent.record'],
  'ROLE-LOAN-OPS': ['consent.record', 'customer.read'],
  'ROLE-BRANCH-MGR': ['consent.record'],
};

// What migration M-180 (task F-04, staff incentives) grants: the owner sets up plans, prepares and approves a month; the finance executive
// sets up plans and prepares a month (someone else approves it, SOD-04); the branch manager reads the lines of its branches.
// TEST-INC-MIG-04 compares this list with the migration, verify and rollback.
// M-181 (TC-WF3-010, 2026-12-05): a hold on an application is a manager action, so the hold route checks application.hold. The same
// three manager roles that hold application.reopen. TEST-PERM-M181 compares this list with the migration, the verify and the rollback.
const HOLD_CODES_M181 = ['application.hold'];
export const ROLE_GRANTS_M181: Record<string, string[]> = {
  'ROLE-TEAM-MGR': HOLD_CODES_M181,
  'ROLE-BRANCH-MGR': HOLD_CODES_M181,
  'ROLE-ORG-OWNER': HOLD_CODES_M181,
};

export const ROLE_GRANTS_M180: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['incentive.read', 'incentive.manage', 'incentive.approve'],
  'ROLE-FINANCE-EXEC': ['incentive.read', 'incentive.manage'],
  'ROLE-BRANCH-MGR': ['incentive.read'],
};

// What migration M-161 (manual test re-test 7 of 2026-12-03, DEF-22, owner Prathamesh) grants: message.send, the list of M-045. M-006 and
// M-045 granted it only to the roles of the tenants that existed when they ran, and this seed never had it, so a tenant provisioned from it
// had no Dispatch Message button. A test compares this list with the migration's rows and with tools/sql/0161/verify.sql (TEST-PERM-M161).
export const ROLE_GRANTS_M161: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['message.send'],
  'ROLE-TENANT-ADMIN': ['message.send'],
  'ROLE-BRANCH-MGR': ['message.send'],
  'ROLE-TEAM-MGR': ['message.send'],
  'ROLE-RM': ['message.send'],
  'ROLE-SALES-EXEC': ['message.send'],
  'ROLE-LOAN-OPS': ['message.send'],
};

// What migration M-168 (manual test round R11 of 2026-12-05, DEF-R11-03; first numbered 0165, renumbered because the import.run grants took
// 0165 on beta first) grants: the five automation codes of M-041 to the DSA owner and Tenant admin. M-041 granted them only on the tenants
// that existed when it ran, and this seed gave Tenant admin automation.manage and automation.operate, codes the automation API never checks,
// so nobody could open Automation. TEST-PERM-M168 compares.
const AUTOMATION_CODES_M168 = [
  'automation.read',
  'automation.author',
  'automation.approve',
  'automation.execute',
  'automation.operator',
];
export const ROLE_GRANTS_M168: Record<string, string[]> = {
  'ROLE-ORG-OWNER': AUTOMATION_CODES_M168,
  'ROLE-TENANT-ADMIN': AUTOMATION_CODES_M168,
};

// What migration M-117 (P4-14 telephony dialler, owner Bhushan) grants. Additive; a test compares this list with the migration's rows and with
// tools/sql/batch/117.verify.sql. The telecaller, the RM and the branch manager place calls; managers and Compliance open recordings.
export const ROLE_GRANTS_M117: Record<string, string[]> = {
  'ROLE-SALES-EXEC': ['telephony.call'],
  'ROLE-RM': ['telephony.call'],
  'ROLE-BRANCH-MGR': ['telephony.call', 'call_recording.read'],
  'ROLE-TEAM-MGR': ['call_recording.read'],
  'ROLE-COMPLIANCE': ['call_recording.read'],
};

/** M-156 (P3-01 follow-up, 2026-12-01): the telecaller calls and hands over; the RM or a manager qualifies or disqualifies. */
export const ROLE_GRANT_TRIMS_M156: Record<string, string[]> = {
  'ROLE-SALES-EXEC': ['lead.qualify'],
};

export const ROLE_GRANT_TRIMS: Record<string, string[]> = {
  'ROLE-BRANCH-MGR': [
    'verification.perform',
    'finance.view',
    'invoice.view',
    'reconciliation.view',
    'ledger.view',
    'role.read',
    'integration.manage',
    'integration.read',
    'api.manage',
    'api.read',
    'webhook.manage',
    'automation.execute',
    'automation.read',
  ],
  'ROLE-TENANT-ADMIN': [
    'platform.console',
    'platform.flags',
    'platform.jobs',
    'platform.master_data',
    'platform.release',
    'platform.support_access',
    'lead.read',
    'lead.create',
    'lead.update',
    'lead.qualify',
    'lead.assign',
    'customer.read',
    'customer.create',
    'customer.update',
    'application.read',
    'application.create',
    'application.update',
    'application.review',
    'lender_case.read',
    'lender_case.submit',
    'lender_case.update_status',
    'sanction.read',
    'sanction.record',
    'disbursement.read',
    'disbursement.record',
    'disbursement.verify',
    'disbursement.exception_approve',
    'verification.read',
    'verification.perform',
    'eligibility.read',
    'eligibility.override',
    'share.create',
  ],
  'ROLE-LOAN-OPS': [
    'automation.execute',
    'automation.read',
    'connector.read',
    'connector.manage',
    'connector.attribution_change',
    'connector.dispute_resolve',
    'connector.bank_account_manage',
    'connector.agreement_manage',
    'connector.portal_user_manage',
  ],
  'ROLE-RM': ['privacy.read'],
  'ROLE-TEAM-MGR': ['privacy.read'],
  'ROLE-SALES-EXEC': ['customer.read', 'privacy.read'],
  'ROLE-COMPLIANCE': ['attendance.read'],
  'ROLE-FINANCE-EXEC': ['attendance.read'],
  // M-104 also trimmed ROLE-COMMISSION-APPROVER, which M-105 retired and M-119 deleted: the seed has no such role.
};

// M-195 (calling lists, 2026-12-14): the DSA owner shares lists out and the telecaller works their own entries. TEST-PERM-M195 compares
// this list with the migration, verify and rollback.
export const ROLE_GRANTS_M195: Record<string, string[]> = {
  'ROLE-ORG-OWNER': ['calling_list.manage'],
  'ROLE-SALES-EXEC': ['calling_list.work'],
};

// A tenant provisioned from this seed gets the sub-permissions (M-098) that an existing tenant got from the migration's backfill, so the
// two match. Derived, not listed, so the seed and the migration cannot drift. The M-099 grants go on after the backfill, as they do in
// the database: they are listed in full, including the sub-permissions a role is meant to hold (Compliance gets report.read, not
// performance.read). The M-104 trims come off last, as in the database.
export const ROLES: RoleSeed[] = BASE_ROLES.map((r) => ({
  ...r,
  permissions: [
    ...new Set([
      ...withSubPermissionBackfill(r.permissions),
      ...(ROLE_GRANT_FIXES[r.code] ?? []),
      ...(ROLE_GRANTS_M120[r.code] ?? []),
      ...(ROLE_GRANTS_M106[r.code] ?? []),
      ...(ROLE_GRANTS_M133[r.code] ?? []),
      ...(ROLE_GRANTS_M130[r.code] ?? []),
      ...(ROLE_GRANTS_M136[r.code] ?? []),
      ...(ROLE_GRANTS_M124[r.code] ?? []),
      ...(ROLE_GRANTS_M139[r.code] ?? []),
      ...(ROLE_GRANTS_M149[r.code] ?? []),
      ...(ROLE_GRANTS_M161[r.code] ?? []),
      ...(ROLE_GRANTS_M165[r.code] ?? []),
      ...(ROLE_GRANTS_M167[r.code] ?? []),
      ...(ROLE_GRANTS_M168[r.code] ?? []),
      ...(ROLE_GRANTS_M170[r.code] ?? []),
      ...(ROLE_GRANTS_M172[r.code] ?? []),
      ...(ROLE_GRANTS_M175[r.code] ?? []),
      ...(ROLE_GRANTS_M180[r.code] ?? []),
      ...(ROLE_GRANTS_M181[r.code] ?? []),
      ...(ROLE_GRANTS_M195[r.code] ?? []),
    ]),
  ]
    .filter((p) => !(ROLE_GRANT_TRIMS[r.code] ?? []).includes(p))
    .filter((p) => !(ROLE_GRANT_TRIMS_M156[r.code] ?? []).includes(p)),
}));

export const TEAM = {
  name: 'MUM01 Sales',
  branch: 'MUM01',
  manager: 'teammgr',
  members: ['rm1', 'rm2', 'sales1'],
};

export const USERS: UserSeed[] = [
  {
    handle: 'admin',
    displayName: 'Asha Admin',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-ORG-OWNER', scope: 'TENANT' }],
  },
  {
    handle: 'owner',
    displayName: 'Omkar Owner',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-ORG-OWNER', scope: 'TENANT' }],
  },
  {
    handle: 'branchmgr',
    displayName: 'Bhavna Branch',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-BRANCH-MGR', scope: 'BRANCH', branches: ['MUM01'] }],
  },
  {
    handle: 'teammgr',
    displayName: 'Tarun Team',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-TEAM-MGR', scope: 'TEAM' }],
  },
  { handle: 'rm1', displayName: 'Riya RM', branch: 'MUM01', roles: [{ code: 'ROLE-RM', scope: 'OWN' }] },
  { handle: 'rm2', displayName: 'Rohan RM', branch: 'MUM01', roles: [{ code: 'ROLE-RM', scope: 'OWN' }] },
  {
    handle: 'sales1',
    displayName: 'Sameer Sales',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-SALES-EXEC', scope: 'OWN' }],
  },
  {
    handle: 'loanops',
    displayName: 'Lata Loan Ops',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-LOAN-OPS', scope: 'BRANCH', branches: ['MUM01', 'PUN01'] }],
  },
  {
    handle: 'compliance',
    displayName: 'Chetan Compliance',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-COMPLIANCE', scope: 'TENANT' }],
  },
  {
    // Rule author and Rule approver were merged into Lender policy manager (M-105) and deleted (M-119). Two separate holders
    // keep SOD-01 testable: one drafts a rule, the other approves it.
    handle: 'ruleauthor',
    displayName: 'Rekha Author',
    branch: 'MUM01',
    // M-105 merged Rule author and Rule approver into Lender policy manager; both demo users hold it, as on hosted. SOD-01 still
    // keeps each from approving what they drafted, so one authors and the other approves.
    roles: [{ code: 'ROLE-POLICY-MGR', scope: 'TENANT' }],
  },
  {
    handle: 'ruleapprover',
    displayName: 'Ravi Approver',
    branch: 'MUM01',
    roles: [{ code: 'ROLE-POLICY-MGR', scope: 'TENANT' }],
  },
  { handle: 'rmpune', displayName: 'Pooja RM', branch: 'PUN01', roles: [{ code: 'ROLE-RM', scope: 'OWN' }] },
];

/** INTAKE and UNASSIGNED per branch (one of each is enforced by unique indexes), plus the team queue. */
export const QUEUES = [
  ...BRANCHES.flatMap((b) => [
    {
      code: `${b.code}-INTAKE`,
      name: `${b.name} intake`,
      kind: 'INTAKE',
      branch: b.code,
      team: false,
      recordTypes: ['LEAD'],
    },
    {
      code: `${b.code}-UNASSIGNED`,
      name: `${b.name} unassigned`,
      kind: 'UNASSIGNED',
      branch: b.code,
      team: false,
      recordTypes: ['LEAD', 'TASK'],
    },
  ]),
  {
    code: 'MUM01-SALES',
    name: 'MUM01 Sales team',
    kind: 'TEAM',
    branch: 'MUM01',
    team: true,
    recordTypes: ['LEAD', 'TASK'],
  },
] as const;

/** queue code → members. `assign` lets the member assign records from the queue. */
export const QUEUE_MEMBERS: Record<string, { handle: string; assign?: boolean }[]> = {
  'MUM01-INTAKE': [
    { handle: 'sales1' },
    { handle: 'rm1' },
    { handle: 'rm2' },
    { handle: 'branchmgr', assign: true },
  ],
  'MUM01-UNASSIGNED': [
    { handle: 'branchmgr', assign: true },
    { handle: 'teammgr', assign: true },
  ],
  'PUN01-INTAKE': [{ handle: 'rmpune' }],
  'PUN01-UNASSIGNED': [{ handle: 'rmpune', assign: true }],
  'MUM01-SALES': [
    { handle: 'teammgr', assign: true },
    { handle: 'rm1' },
    { handle: 'rm2' },
    { handle: 'sales1' },
  ],
};

// Short local-only logins: admin@alpha.com, rm1@beta.com … (synthetic; mail only reaches the local Mailpit).
export const emailFor = (tenant: TenantSeed, handle: string) =>
  `${handle}@${tenant.slug.replace(/^demo-/, '')}.com`;
