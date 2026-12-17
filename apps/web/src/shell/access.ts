// The one place that says who may see which screen (owner: Dev 1; audit F-07, F-08, F-13 to F-15 in docs/PERMISSION_UI_VISIBILITY_AUDIT.md).
// The sidebar, the Home cards and the route guard in AppLayout all read NAV_GROUPS and EXTRA_ROUTE_RULES through the functions below, so a
// screen cannot be hidden in one place and open in another. This is presentation only: the API enforces every permission itself, and nothing
// here grants access. A screen the API answers with 403 for a role is hidden from that role; a screen with no rule is open to every signed-in
// user of a customer tenant by decision (Home, Notifications, Lenders, Products, Workforce, account Security).

import { withLegacy, type PermissionCode } from '@dsa/contracts';

/**
 * What a screen needs. Every part that is present must hold: the tenant must have the module switched on, the user must hold at
 * least one of `anyOf`, and all of `allOf`. A rule with none of them is open to every signed-in user of a customer tenant.
 */
export interface AccessRule {
  /** A gated module (MOD-TEN entitlement). Hidden when the tenant has it off: the API answers 403 MODULE_NOT_ENABLED for it. */
  module?: string;
  /** Shown only to users holding at least one of these permissions. */
  anyOf?: string[];
  /** Shown only to users holding every one of these permissions. */
  allOf?: string[];
  /** A connector portal login only. Staff never see it: the page has nothing for them. */
  connectorOnly?: boolean;
  /**
   * Left out of the sidebar of a person whose every role is listed (the DSA owner has no call queue, field visits or support tickets of
   * their own). The permission rule still decides the route and the API: this only keeps the menu short.
   */
  notForRoles?: string[];
}

/** A screen that opens as a tab of a menu item instead of having a menu item of its own. */
export interface NavTab extends AccessRule {
  label: string;
  to: string;
}

export interface NavItem extends AccessRule {
  label: string;
  /** Route when the screen exists. Omit for modules that are not built yet. */
  to?: string;
  /** Spec reference, shown in the tooltip for items that are not built. */
  task?: string;
  /**
   * Screens that open as tabs on this item's page. The item stays highlighted on them, a notification for one of them dots it, and it
   * is shown (leading to the first tab the person may open) to someone who may open a tab but not the item's own screen.
   */
  tabs?: NavTab[];
}

/**
 * The permissions that open a screen: the sub-permission(s) given and, until the role matrix is applied, the coarse codes that opened it
 * before the split (withLegacy). The API accepts the same set, so a screen the sidebar shows is a screen the API serves.
 */
const opens = (...codes: PermissionCode[]): string[] => [...new Set(codes.flatMap((c) => withLegacy(c)))];

/** May the user pass this rule? `disabledModules` comes from GET /v1/me; absent means every module is on. */
export function ruleAllows(
  rule: AccessRule,
  can: (code: string) => boolean,
  disabledModules: readonly string[] = [],
): boolean {
  if (rule.module && disabledModules.includes(rule.module)) return false;
  if (rule.anyOf && !rule.anyOf.some(can)) return false;
  if (rule.allOf && !rule.allOf.every(can)) return false;
  return true;
}

export interface NavGroup {
  title: string;
  /** Hidden unless the user can administer the tenant. */
  adminOnly?: boolean;
  items: NavItem[];
}

// Permissions the API checks for each screen (DSA Notion module pages MSG, GRV, LCS and SND; the routers for the rest).
// Each screen is filtered by the permission its list endpoint enforces, so a role never sees a screen that would answer 403. The
// sub-permissions (opens(...)) give a screen its own code where one coarse code used to open several (finance.view, application.read,
// report.read, customer.read), and `module` hides a screen whose module the tenant has switched off. Items with no rule (Home,
// Notifications, the account Security page and the Soon items) are open to every signed-in user: they belong to the person, not a role.
const RULE_AUTHORING = ['rule.author', 'rule.simulate'];
const OWNER_ONLY = ['ROLE-ORG-OWNER'];
/** A Relationship manager works leads, customers and applications: no calling queue and no partner screens in the menu. */
const NOT_FOR_OWNER_OR_RM = ['ROLE-ORG-OWNER', 'ROLE-RM'];
const NOT_FOR_RM = ['ROLE-RM'];
// The Owner's menu leaves out only the screens that are a checker's own work: the activity log, the document workbench and the two
// verification screens. They stay one search away: the menu search and the route guard follow the permission, not this list.
/** Field visits are an RM's and a manager's planned visits; a Telecaller works the phone and has none. */
const NOT_FOR_OWNER_OR_TELECALLER = ['ROLE-ORG-OWNER', 'ROLE-SALES-EXEC'];

// The document workbench is for people who hold a document permission (view, download, review, waive): application.read opens
// the application, not the workbench. document.upload is not here: it belongs to Document sharing (customer upload links).
const DOCUMENTS_SCREEN: NavTab = {
  label: 'Documents',
  to: '/documents',
  anyOf: ['document.view', 'document.download', 'document.review', 'document.waive'],
  notForRoles: OWNER_ONLY,
};
const DOCUMENT_TABS: NavTab[] = [
  {
    label: 'Document sharing',
    to: '/document-sharing',
    anyOf: ['document.upload', 'share.create'],
    module: 'MOD-DSH',
  },
  {
    // The verification list is for the people who run or oversee checks (task P0-07). An RM holds verification.read so the
    // application page can show document status, but has no use for the list itself.
    label: 'Verification',
    to: '/verifications',
    allOf: ['verification.read'],
    anyOf: [
      'verification.perform',
      'verification.create',
      'verification.update',
      'verification.complete',
      'application.review',
      'audit.read',
    ],
    module: 'MOD-VER',
    notForRoles: OWNER_ONLY,
  },
  {
    // The workbench lists the requests (verification.read) and records the checks (verification.perform): it needs both.
    label: 'Verification workbench',
    to: '/verifications/workbench',
    allOf: ['verification.read', 'verification.perform'],
    module: 'MOD-VER',
    notForRoles: OWNER_ONLY,
  },
];
/** The tabs of the Documents page, in order: the checklists first, then the screens that open beside them. */
export const DOCUMENT_SCREENS: NavTab[] = [DOCUMENTS_SCREEN, ...DOCUMENT_TABS];

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Workspace',
    items: [
      { label: 'Home', to: '/' },
      { label: 'Tasks', to: '/tasks', anyOf: ['task.read'] },
      {
        label: 'Approvals',
        to: '/approvals',
        anyOf: ['config.manage', 'commission.plan.approve', 'payout.approve'],
      },
      { label: 'Activity', to: '/activities', anyOf: opens('activity.read'), notForRoles: OWNER_ONLY },
      // F-06 (Bhushan): the RM's planned visits for the day, and the team's planned against done for a manager.
      {
        label: 'Field visits',
        to: '/visits',
        anyOf: ['activity.create', 'attendance.manage'],
        notForRoles: NOT_FOR_OWNER_OR_TELECALLER,
      },
      { label: 'Notifications', to: '/notifications' },
      // F-04: a person's own incentives of approved months. incentive.own (M-187) is given to every role but the owner, and an administrator
      // gives it to a role that is paid an incentive. The API (GET /v1/staff-incentives/me) returns only the caller's own lines.
      { label: 'My incentives', to: '/my-incentives', anyOf: ['incentive.own'] },
      // P4-12 (Dipanshu): the problems I reported to the support desk, and the desk queue for managers.
      {
        label: 'My support tickets',
        to: '/support',
        anyOf: ['support_ticket.create', 'support_ticket.manage'],
        notForRoles: OWNER_ONLY,
      },
      {
        label: 'Support desk',
        to: '/support-desk',
        anyOf: ['support_ticket.manage'],
      },
    ],
  },
  {
    title: 'Sales & CRM',
    items: [
      { label: 'Leads', to: '/leads', anyOf: ['lead.read'] },
      // P3-01: the telecaller's own calling queue (own leads and their queues' leads, next lead, call outcome, handover).
      {
        label: 'Call queue',
        to: '/leads/calls',
        anyOf: ['lead.update'],
        notForRoles: NOT_FOR_OWNER_OR_RM,
      },
      // Calling lists (M-195): the owner uploads names and numbers and gives them to telecallers, who call them from the Call queue.
      { label: 'Calling list', to: '/leads/calling-list', anyOf: ['calling_list.manage'] },
      { label: 'Customers', to: '/customers', anyOf: ['customer.read'] },
      { label: 'Messaging', to: '/messaging', anyOf: ['message.send', ...opens('message_template.manage')] },
      { label: 'Complaints', to: '/complaints', anyOf: opens('complaint.read') },
    ],
  },
  {
    title: 'Loans',
    items: [
      { label: 'Applications', to: '/applications', anyOf: ['application.read'] },
      // One menu item for everything about documents: the checklists, the customer upload links and the two verification screens open as
      // tabs on the Documents page (DocumentsSectionTabs). A person who can open only one of them lands on that one.
      {
        label: 'Documents',
        to: DOCUMENTS_SCREEN.to,
        anyOf: DOCUMENTS_SCREEN.anyOf,
        notForRoles: DOCUMENTS_SCREEN.notForRoles,
        tabs: DOCUMENT_TABS,
      },
      { label: 'Banking partner cases', to: '/lender-cases', anyOf: opens('lender_case.read') },
      // F-05: lender emails read against each lender's rules; the ones not applied automatically wait here for review.
      {
        label: 'Banking partner emails',
        to: '/lender-emails',
        anyOf: ['lender_case.update_status', 'integration.manage'],
      },
      {
        label: 'Loan approvals and payouts',
        to: '/sanctions',
        anyOf: opens('sanction.read', 'disbursement.read'),
      },
      // P1-04: lender_policy.read opens the lender page too, so a Lender policy manager (the SOD-01 checker) reaches the policy card.
      {
        label: 'Banking partners',
        to: '/lenders',
        anyOf: ['lender.read', 'lender_policy.read'],
        // A Relationship manager sees lender results on the lead and the application; the lender directory is for operations and policy.
        notForRoles: NOT_FOR_RM,
      },
      { label: 'Products', to: '/products', anyOf: ['product.read'] },
    ],
  },
  {
    title: 'Finance and payments',
    items: [
      { label: 'Commission', to: '/commission', anyOf: opens('commission.view'), module: 'MOD-COM' },
      { label: 'Payouts', to: '/payouts', anyOf: opens('payout.view'), module: 'MOD-PAY' },
      {
        label: 'Invoices',
        to: '/invoices',
        anyOf: opens('invoice.view'),
        module: 'MOD-INV',
      },
      // F-04: plans, the monthly runs, approval and the payroll file (incentive.read for a branch manager's own branch lines).
      {
        label: 'Staff incentives',
        to: '/staff-incentives',
        anyOf: ['incentive.read', 'incentive.manage', 'incentive.approve'],
      },
      {
        label: 'Payment matching',
        to: '/reconciliation',
        anyOf: opens('reconciliation.view'),
        module: 'MOD-REC',
      },
    ],
  },
  {
    title: 'Partners & Operations',
    items: [
      {
        label: 'Connectors',
        to: '/connectors',
        anyOf: ['connector.read'],
        module: 'MOD-CON',
        notForRoles: NOT_FOR_RM,
      },
      { label: 'Workforce', to: '/workforce', anyOf: opens('attendance.read') },
      { label: 'Connector portal', to: '/connector-portal', connectorOnly: true, module: 'MOD-CPT' },
    ],
  },
  {
    title: 'Analytics & Performance',
    items: [
      {
        label: 'Performance Dashboard',
        to: '/performance',
        anyOf: opens('performance.read'),
        module: 'MOD-RPT',
      },
      {
        label: 'Targets',
        to: '/targets',
        anyOf: opens('target.read'),
        module: 'MOD-PERF',
      },
      {
        label: 'Leaderboard',
        to: '/performance/leaderboard',
        anyOf: opens('performance.read'),
        module: 'MOD-PERF',
      },
      // F-07: one question to each customer after disbursement; the report and the low scores to review, and its settings for an admin.
      {
        label: 'Customer feedback',
        to: '/feedback',
        anyOf: ['report.read', 'report.manage', 'config.manage'],
      },
      {
        label: 'Reports',
        to: '/reports',
        anyOf: ['report.read', 'report.manage'],
        module: 'MOD-RPT',
      },
    ],
  },
  {
    title: 'Governance & Administration',
    items: [
      { label: 'Rule sets', to: '/rules', anyOf: RULE_AUTHORING },
      { label: 'Decisions', to: '/decisions', anyOf: ['rule.simulate'] },
      {
        label: 'Automation rules',
        to: '/automations',
        anyOf: [
          'automation.read',
          'automation.author',
          'automation.approve',
          'automation.execute',
          'automation.operator',
        ],
        module: 'MOD-WFA',
      },
      { label: 'Users', to: '/users', anyOf: opens('user.read') },
      // Role administration only (task P0-07). The API still lets user.manage read roles, because assigning a role on the Users screen
      // needs the list; that is not a reason to show a branch manager the role and permission matrix.
      { label: 'Access control', to: '/roles', anyOf: ['role.read', 'role.manage'] },
      { label: 'Organisation', to: '/admin/organisation', anyOf: opens('org.manage') },
      { label: 'Branches', to: '/admin/branches', anyOf: opens('org.manage') },
      { label: 'Teams', to: '/admin/teams', anyOf: opens('team.manage') },
      { label: 'Work queues', to: '/admin/queues', anyOf: opens('team.manage') },
      { label: 'Configuration', to: '/config', anyOf: opens('settings.manage') },
      { label: 'Audit', to: '/audit', anyOf: ['audit.read', 'audit.export_evidence'] },
      { label: 'Privacy and consent', to: '/privacy', anyOf: opens('privacy.read') },
      // P4-16: who the organisation will not take on (mobile numbers, e-mail addresses, PANs, employers).
      { label: 'Negative list', to: '/fraud/negative-list', anyOf: ['fraud.read'] },
      { label: 'Security', to: '/account/security' },
      {
        label: 'Integrations',
        to: '/integrations',
        anyOf: ['integration.read', 'integration.manage', 'config.manage'],
      },
      // P4-02: ad-platform webhooks (Facebook, Google Ads, JustDial) that create scored leads.
      {
        label: 'Lead sources',
        to: '/settings/lead-sources',
        anyOf: ['integration.manage', 'integration.read'],
      },
      // P4-14: the phone each user takes calls on (API-TEL-006/007 answer 403 without settings.manage or config.manage).
      { label: 'Telephony', to: '/settings/telephony', anyOf: ['settings.manage', 'config.manage'] },
      // F-09 (Bhushan): the DSA owner's switch for the partner portal.
      { label: 'Partner portal', to: '/settings/partner-portal', anyOf: ['partner_portal.manage'] },
      {
        label: 'Import and export',
        to: '/admin/import-export',
        anyOf: [...opens('import.read'), 'export.run'],
      },
      { label: 'Platform Console', to: '/platform-admin', anyOf: ['platform.console'] },
    ],
  },
];

/**
 * Screens that have a route but no sidebar entry, or that need more than the section they sit in. The longest matching path wins, so
 * '/leads/new' (create) is stricter than '/leads' (read). Every other route is covered by the nav item whose path is its prefix.
 */
export const EXTRA_ROUTE_RULES: (AccessRule & { to: string })[] = [
  { to: '/leads/new', anyOf: ['lead.create'] },
  // The duplicate review queue (API-LEAD-008) answers 403 without lead.merge.
  { to: '/leads/duplicates', anyOf: ['lead.merge'] },
  { to: '/permissions', anyOf: ['role.read', 'role.manage'] },
  { to: '/grievances', anyOf: opens('complaint.read') },
  { to: '/message-templates', anyOf: ['message.send', ...opens('message_template.manage')] },
  { to: '/admin/integrations', anyOf: ['integration.read', 'integration.manage', 'config.manage'] },
  { to: '/platform-console', anyOf: ['platform.console'] },
  // The /admin layout page itself (its sections are the Administration items above).
  { to: '/admin', anyOf: [...opens('org.manage'), ...opens('team.manage'), ...opens('settings.manage')] },
];

/** A platform operator has no customer data, so the menu offers only these screens (the API refuses the rest anyway). */
const PLATFORM_REALM_SCREENS = new Set(['/', '/platform-admin', '/account/security']);
const PLATFORM_PATHS = ['/platform-admin', '/platform-console'];
/**
 * What a connector portal login sees: the portal and nothing else. It holds no role, so the staff menu (whose items without a permission
 * rule are open to every staff user) does not apply to it.
 */
export const CONNECTOR_LOGIN_GROUPS: NavGroup[] = [
  {
    title: 'Partner',
    items: [
      { label: 'Connector Portal', to: '/connector-portal' },
      { label: 'Commission statements', to: '/connector-portal/statements' },
      { label: 'Disputes', to: '/connector-portal/disputes' },
    ],
  },
  {
    title: 'Account',
    items: [
      { label: 'Profile settings', to: '/account/profile' },
      { label: 'Security', to: '/account/security' },
    ],
  },
];

/**
 * A menu link stays highlighted on the pages under it (/leads on a lead's page), except where another menu item is the closer match:
 * on /leads/calling-list only "Calling list" is highlighted, not "Leads" as well.
 */
export function hasCloserMenuItem(to: string, pathname: string, menu: readonly NavGroup[]): boolean {
  return menu.some((g) =>
    g.items.some(
      (i) => !!i.to?.startsWith(`${to}/`) && (pathname === i.to || pathname.startsWith(`${i.to}/`)),
    ),
  );
}

/** A person whose every role is in a screen's notForRoles does not get it in the menu (someone who also holds another role does). */
const hiddenForHeldRoles = (rule: AccessRule, heldRoles: readonly string[]): boolean =>
  !!rule.notForRoles && heldRoles.length > 0 && heldRoles.every((r) => rule.notForRoles!.includes(r));

/**
 * The tabs of the Documents page this person is offered: the screens they may open, leaving out the checker screens for the roles that
 * do not do that work (the DSA owner). The page of a screen left out still opens by its link.
 */
export function visibleDocumentScreens(
  can: (code: string) => boolean,
  disabledModules: readonly string[] = [],
  heldRoles: readonly string[] = [],
): NavTab[] {
  return DOCUMENT_SCREENS.filter(
    (s) => !hiddenForHeldRoles(s, heldRoles) && routeAllowed(s.to, can, false, disabledModules),
  );
}

/**
 * Groups and items the current user may see. A group with no visible item is dropped. `connectorLogin` is a connector portal login,
 * which holds no role and sees the portal only; `disabledModules` is from GET /v1/me (tenant entitlements).
 */
export function visibleGroups(
  isAdmin: boolean,
  can: (code: string) => boolean = () => false,
  platformRealm = false,
  connectorLogin = false,
  disabledModules: readonly string[] = [],
  heldRoles: readonly string[] = [],
): NavGroup[] {
  if (connectorLogin) return CONNECTOR_LOGIN_GROUPS;
  const hiddenForRoles = (i: AccessRule) => hiddenForHeldRoles(i, heldRoles);
  const shown = (i: NavItem) =>
    (!platformRealm || (!!i.to && PLATFORM_REALM_SCREENS.has(i.to))) &&
    // The Platform Console belongs to the platform realm only. A customer-tenant role that holds platform.console by mistake
    // (found on hosted, 2026-10-17) must not get a menu entry that leads to a refusal.
    (platformRealm || i.to !== '/platform-admin') &&
    // The connector portal is for connector logins; staff have nothing there.
    !i.connectorOnly &&
    !hiddenForRoles(i) &&
    ruleAllows(i, can, disabledModules);
  // An item with tabs is shown when its own screen or one of its tabs may be opened; it leads to the first of them the person may open.
  const withTabs = (i: NavItem): NavItem[] => {
    if (!i.tabs) return shown(i) ? [i] : [];
    const own = shown(i);
    const tabs = platformRealm
      ? []
      : i.tabs.filter((t) => !hiddenForRoles(t) && ruleAllows(t, can, disabledModules));
    const first = own ? i.to : tabs[0]?.to;
    return first ? [{ ...i, to: first, tabs }] : [];
  };
  // A platform operator holds no tenant admin permission, yet its one admin-group screen is the Platform Console.
  return NAV_GROUPS.filter((g) => !g.adminOnly || isAdmin || platformRealm)
    .map((g) => ({ ...g, items: g.items.flatMap(withTabs) }))
    .filter((g) => g.items.length > 0);
}

const underPath = (pathname: string, to: string): boolean =>
  to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);

/** Is this page the item's own screen or one of its tabs? The menu item stays highlighted on all of them. */
export const itemHoldsPath = (item: NavItem, pathname: string): boolean =>
  (!!item.to && underPath(pathname, item.to)) || !!item.tabs?.some((t) => underPath(pathname, t.to));

/** The rule that governs a path: the longest matching nav item or extra rule. Undefined for a path no rule covers (the not-found page). */
/**
 * Screens nested under a record id, which the prefix rules above cannot name. Checked before them (role audit 2026-12-09, OP-03: the
 * application's lender-case screen opened for anyone who could read the application and then failed with 403).
 */
const NESTED_ROUTE_RULES: { pattern: RegExp; rule: AccessRule & { to: string } }[] = [
  {
    pattern: /^\/applications\/[^/]+\/lender-cases$/,
    rule: { to: '/applications/:applicationId/lender-cases', anyOf: opens('lender_case.read') },
  },
];

export function ruleFor(pathname: string): (AccessRule & { to: string }) | undefined {
  const nested = NESTED_ROUTE_RULES.find((r) => r.pattern.test(pathname));
  if (nested) return nested.rule;
  const candidates = [
    ...NAV_GROUPS.flatMap((g) => g.items).filter((i): i is NavItem & { to: string } => !!i.to),
    // A screen that opens as a tab of a menu item has a rule of its own.
    ...NAV_GROUPS.flatMap((g) => g.items).flatMap((i) => i.tabs ?? []),
    ...EXTRA_ROUTE_RULES,
  ];
  return candidates
    .filter((c) => underPath(pathname, c.to))
    .sort((a, b) => b.to.length - a.to.length)
    .at(0);
}

/**
 * May this user open this screen? Used by the route guard, the search, the Settings hub and the Home cards, so a link is offered only
 * where the page would open. Fails closed: `can` must be given (permissions not loaded means no); a platform operator reaches only the
 * Platform Console, Home and its own account security; a customer-tenant user never reaches the Platform Console, whatever it holds; a
 * screen of a module the tenant has switched off is closed (`disabledModules`, from GET /v1/me).
 */
export function routeAllowed(
  pathname: string,
  can: (code: string) => boolean,
  platformRealm: boolean,
  disabledModules: readonly string[] = [],
): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const isPlatformPath = PLATFORM_PATHS.some((p) => underPath(path, p));
  if (platformRealm) {
    return (
      path === '/' ||
      path === '/account/security' ||
      path === '/settings' ||
      (isPlatformPath && can('platform.console'))
    );
  }
  if (isPlatformPath) return false;
  const rule = ruleFor(path);
  if (!rule) return true; // the not-found page
  if (rule.connectorOnly) return false; // a connector login is routed to its portal before this check is reached
  return ruleAllows(rule, can, disabledModules);
}

export interface SearchableItem {
  id: string;
  label: string;
  category: string;
  submodule?: string;
  description?: string;
  to: string;
  keywords?: string[];
  /** Not consulted by search: the route rule for `to` decides (getSearchableItems). Kept as a hint for readers of this list. */
  anyOf?: string[];
  adminOnly?: boolean;
}

export const ALL_SEARCHABLE_ITEMS: SearchableItem[] = [
  // Workspace
  {
    id: 'home',
    label: 'Home',
    category: 'Workspace',
    to: '/',
    description: 'CRM Overview and role-based dashboard',
    keywords: ['dashboard', 'overview', 'summary', 'metrics'],
  },
  {
    id: 'tasks',
    label: 'Tasks',
    category: 'Workspace',
    to: '/tasks',
    anyOf: ['task.read'],
    description: 'Assigned workflow tasks and activities',
    keywords: ['todo', 'assignments', 'queue', 'pending'],
  },
  {
    id: 'approvals',
    label: 'Approvals',
    category: 'Workspace',
    to: '/approvals',
    anyOf: ['config.manage', 'commission.plan.approve', 'payout.approve'],
    description: 'Pending approvals for support access, payouts and plans',
    keywords: ['review', 'approve', 'signoff', 'support access', 'payout review'],
  },
  {
    id: 'activities',
    label: 'Activity',
    category: 'Workspace',
    to: '/activities',
    anyOf: ['lead.read', 'customer.read', 'application.read', 'activity.create'],
    description: 'Call logs, notes, meetings, and interaction history',
    keywords: ['log', 'calls', 'meetings', 'notes', 'timeline'],
  },
  {
    id: 'notifications',
    label: 'Notifications',
    category: 'Workspace',
    to: '/notifications',
    description: 'System alerts, task updates, and messages',
    keywords: ['alerts', 'messages', 'inbox', 'unread'],
  },
  {
    id: 'my-support-tickets',
    label: 'My support tickets',
    category: 'Workspace',
    to: '/support',
    anyOf: ['support_ticket.create', 'support_ticket.manage'],
    description: 'Problems you reported to the internal support desk',
    keywords: ['support', 'tickets', 'help', 'report problem', 'bug'],
  },
  {
    id: 'support-desk',
    label: 'Support desk',
    category: 'Workspace',
    to: '/support-desk',
    anyOf: ['support_ticket.manage'],
    description: 'Support tickets, their causes and time limits',
    keywords: ['support desk', 'support queue', 'tickets', 'sla', 'root cause'],
  },

  // Sales & CRM
  {
    id: 'leads',
    label: 'Leads',
    category: 'Sales & CRM',
    to: '/leads',
    anyOf: ['lead.read'],
    description: 'Borrower inquiries and sales pipeline',
    keywords: ['prospects', 'inquiries', 'sales', 'pipeline'],
  },
  {
    id: 'leads-calls',
    label: 'Call queue',
    category: 'Sales & CRM',
    submodule: 'Leads',
    to: '/leads/calls',
    anyOf: ['lead.update'],
    description: 'Telecaller queue: next lead to call, call outcomes and handover to the RM',
    keywords: ['telecaller', 'calling', 'call queue', 'next lead', 'callback'],
  },
  {
    id: 'leads-calling-list',
    label: 'Calling list',
    category: 'Sales & CRM',
    submodule: 'Leads',
    to: '/leads/calling-list',
    anyOf: ['calling_list.manage'],
    description: 'Upload names and mobile numbers and give them to telecallers',
    keywords: ['telecaller', 'calling list', 'upload numbers', 'csv', 'do not call'],
  },
  {
    id: 'leads-new',
    label: 'New Lead',
    category: 'Sales & CRM',
    submodule: 'Leads',
    to: '/leads/new',
    anyOf: ['lead.create'],
    description: 'Create and onboard a new loan prospect',
    keywords: ['create lead', 'add lead', 'new prospect', 'capture lead'],
  },
  {
    id: 'leads-duplicates',
    label: 'Duplicate Review',
    category: 'Sales & CRM',
    submodule: 'Leads',
    to: '/leads/duplicates',
    anyOf: ['lead.merge'],
    description: 'Possible duplicates and record merging',
    keywords: ['dedupe', 'merge leads', 'duplicate checks', 'conflict review'],
  },
  {
    id: 'customers',
    label: 'Customers',
    category: 'Sales & CRM',
    to: '/customers',
    anyOf: ['customer.read'],
    description: 'Borrower profiles, contact details, and consents',
    keywords: ['borrowers', 'clients', 'profiles', 'accounts'],
  },
  {
    id: 'messaging',
    label: 'Messaging',
    category: 'Sales & CRM',
    to: '/messaging',
    anyOf: ['message.send', 'config.manage'],
    description: 'Direct SMS, WhatsApp, and email dispatch',
    keywords: ['sms', 'whatsapp', 'email', 'broadcast', 'chat'],
  },
  {
    id: 'message-templates',
    label: 'Message Templates',
    category: 'Sales & CRM',
    submodule: 'Messaging',
    to: '/message-templates',
    anyOf: ['message.send', 'config.manage'],
    description: 'Pre-approved notification templates and merge tags',
    keywords: ['templates', 'dlt', 'sms templates', 'whatsapp templates'],
  },
  {
    id: 'complaints',
    label: 'Complaints',
    category: 'Sales & CRM',
    to: '/complaints',
    anyOf: ['complaint.create', 'complaint.manage'],
    description: 'Customer complaints, dispute tracking, and resolution',
    keywords: ['disputes', 'issues', 'tickets', 'customer support', 'grievance'],
  },

  // Loan Origination
  {
    id: 'applications',
    label: 'Applications',
    category: 'Loans',
    to: '/applications',
    anyOf: ['application.read'],
    description: 'End-to-end loan application processing pipeline',
    keywords: ['loan files', 'applications', 'cases', 'origination'],
  },
  {
    id: 'documents',
    label: 'Documents',
    category: 'Loans',
    to: '/documents',
    anyOf: ['application.read'],
    description: 'Customer document repository and checklist review',
    keywords: ['kyc documents', 'files', 'uploads', 'pan', 'aadhaar', 'bank statements'],
  },
  {
    id: 'document-sharing',
    label: 'Document Sharing',
    category: 'Loans',
    to: '/document-sharing',
    anyOf: ['document.upload', 'share.create'],
    description: 'Generate secure customer document upload links',
    keywords: ['public upload', 'external link', 'customer upload', 'secure share'],
  },
  {
    id: 'verifications',
    label: 'Verification',
    category: 'Loans',
    to: '/verifications',
    anyOf: ['verification.read', 'verification.perform'],
    description: 'Field inspection, residence, and employment checks',
    keywords: ['kyc check', 'field verification', 'tele-verification', 'checks'],
  },
  {
    id: 'verification-workbench',
    label: 'Verification Workbench',
    category: 'Loans',
    submodule: 'Verification',
    to: '/verifications/workbench',
    anyOf: ['verification.read', 'verification.perform'],
    description: 'Credit officer queue for verifying applicant documents and data',
    keywords: ['workbench', 'underwriting', 'document review', 'verification queue'],
  },
  {
    id: 'lender-cases',
    label: 'Banking Partner Cases',
    category: 'Loans',
    to: '/lender-cases',
    anyOf: ['application.read', 'lender_case.submit'],
    description: 'Loan submissions to several banking partners, offers, and decisions',
    keywords: ['bank submission', 'offers', 'banking partner cases', 'lender cases', 'submissions'],
  },
  {
    id: 'sanctions',
    label: 'Loan approvals and payouts',
    category: 'Loans',
    to: '/sanctions',
    anyOf: ['sanction.record', 'disbursement.record', 'disbursement.verify'],
    description: 'Approval letter issuance and loan payout tracking',
    keywords: ['sanction', 'disbursement', 'payout', 'loan approval'],
  },
  {
    id: 'lenders',
    label: 'Banking partners',
    category: 'Loans',
    to: '/lenders',
    description: 'Banks and NBFCs you work with, their contacts and connections',
    keywords: ['banks', 'nbfcs', 'lenders', 'lending partners', 'directory'],
  },
  {
    id: 'products',
    label: 'Products',
    category: 'Loans',
    to: '/products',
    description: 'Loan product schemes, interest rates, and criteria',
    keywords: ['schemes', 'interest rates', 'criteria', 'home loan', 'personal loan'],
  },

  // Finance & Settlement
  {
    id: 'commission',
    label: 'Commission',
    category: 'Finance and payments',
    to: '/commission',
    anyOf: ['finance.view', 'commission.plan.edit', 'commission.plan.approve'],
    description: 'Commission calculation rules, slabs, and earnings',
    keywords: ['commission plans', 'slabs', 'incentives', 'revenue'],
  },
  {
    id: 'payouts',
    label: 'Payouts',
    category: 'Finance and payments',
    to: '/payouts',
    anyOf: ['finance.view', 'payout.request', 'payout.approve', 'payout.record_payment'],
    description: 'Partner payouts and payment batches',
    keywords: ['payout batches', 'transfers', 'agent payout', 'settlement'],
  },
  {
    id: 'invoices',
    label: 'Invoices',
    category: 'Finance and payments',
    to: '/invoices',
    anyOf: ['finance.view', 'invoice.manage'],
    description: 'Tax invoices, billing, and GST compliance records',
    keywords: ['gst invoice', 'billing', 'statements', 'tax invoices'],
  },
  {
    id: 'reconciliation',
    label: 'Payment matching',
    category: 'Finance and payments',
    to: '/reconciliation',
    anyOf: ['finance.view', 'finance.reconcile'],
    description: 'Match bank statements with payouts',
    keywords: ['bank matching', 'discrepancy', 'statement match', 'reconcile', 'reconciliation'],
  },

  // Partners & Operations
  {
    id: 'connectors',
    label: 'Connectors',
    category: 'Partners & Operations',
    to: '/connectors',
    anyOf: ['connector.read', 'connector.manage'],
    description: 'DSA connector agents, brokers, and channel partners',
    keywords: ['agents', 'brokers', 'channel partners', 'onboarding'],
  },
  {
    id: 'workforce',
    label: 'Workforce',
    category: 'Partners & Operations',
    to: '/workforce',
    description: 'Employee roster, operational branches, and roles',
    keywords: ['staff directory', 'employees', 'organization workforce'],
  },
  {
    id: 'connector-portal',
    label: 'Connector Portal',
    category: 'Partners & Operations',
    to: '/connector-portal',
    anyOf: ['connector.read', 'connector.manage'],
    description: 'External connector partner dashboard experience',
    keywords: ['partner portal', 'connector view', 'external portal'],
  },

  // Analytics & Performance
  {
    id: 'performance',
    label: 'Performance Dashboard',
    category: 'Analytics & Performance',
    to: '/performance',
    anyOf: ['report.read'],
    description: 'Business conversion metrics and operational KPIs',
    keywords: ['analytics', 'metrics', 'conversion rate', 'funnel', 'kpi'],
  },
  {
    id: 'targets',
    label: 'Targets',
    category: 'Analytics & Performance',
    to: '/targets',
    anyOf: ['report.read', 'target.manage'],
    description: 'Monthly and quarterly branch and team quotas',
    keywords: ['sales goals', 'quotas', 'branch targets', 'performance targets'],
  },
  {
    id: 'performance-leaderboard',
    label: 'Leaderboard',
    category: 'Analytics & Performance',
    submodule: 'Performance',
    to: '/performance/leaderboard',
    anyOf: ['report.read'],
    description: 'Agent rankings and gamified performance leaderboard',
    keywords: ['rankings', 'top performers', 'gamification', 'leaderboard'],
  },
  {
    id: 'reports',
    label: 'Reports',
    category: 'Analytics & Performance',
    to: '/reports',
    anyOf: ['report.read', 'report.manage'],
    description: 'MIS exports and standard reports',
    keywords: ['mis', 'csv export', 'reporting', 'data list', 'catalogue', 'catalogue'],
  },

  // Governance & Administration
  {
    id: 'rules',
    label: 'Rule Sets',
    category: 'Governance & Administration',
    to: '/rules',
    anyOf: RULE_AUTHORING,
    description: 'Business rules engine, policy sets, and eligibility criteria',
    keywords: ['bre', 'decision rules', 'policy sets', 'loan rules'],
  },
  {
    id: 'decisions',
    label: 'Decisions',
    category: 'Governance & Administration',
    to: '/decisions',
    anyOf: ['rule.simulate'],
    description: 'Automated decision execution audit logs and rule simulations',
    keywords: ['decision log', 'simulation', 'rule evaluation audit'],
  },
  {
    id: 'automations',
    label: 'Automation rules',
    category: 'Governance & Administration',
    to: '/automations',
    anyOf: [
      'automation.read',
      'automation.author',
      'automation.approve',
      'automation.execute',
      'automation.operator',
    ],
    description: 'Event-driven triggers, alerts, and automated actions',
    keywords: ['triggers', 'workflows', 'automated actions', 'event rules'],
  },
  {
    id: 'users',
    label: 'Users',
    category: 'Governance & Administration',
    to: '/users',
    anyOf: ['user.manage'],
    description: 'User accounts, invitations, and status administration',
    keywords: ['accounts', 'staff logins', 'user directory'],
  },
  {
    id: 'users-new',
    label: 'Create User',
    category: 'Governance & Administration',
    submodule: 'Users',
    to: '/users/new',
    anyOf: ['user.manage'],
    description: 'Invite or create a new staff user account',
    keywords: ['new user', 'add user', 'invite user', 'create account'],
  },
  {
    id: 'roles',
    label: 'Access control',
    category: 'Governance & Administration',
    to: '/roles',
    anyOf: ['user.manage', 'role.manage'],
    description: 'Who has which role, their permissions and security rules',
    keywords: ['roles', 'rbac', 'permissions', 'grants', 'access control'],
  },
  {
    id: 'permissions',
    label: 'Permissions Catalog',
    category: 'Governance & Administration',
    submodule: 'Access control',
    to: '/permissions',
    anyOf: ['user.manage', 'role.manage'],
    description: 'Comprehensive directory of system security permissions',
    keywords: ['grants catalog', 'capabilities list', 'permission definitions'],
  },
  {
    id: 'admin-organisation',
    label: 'Organisation',
    category: 'Governance & Administration',
    submodule: 'Administration',
    to: '/admin/organisation',
    // The same rule as the route and the API (org.manage, or config.manage until the split is trimmed).
    anyOf: opens('org.manage'),
    description: 'Legal name, business type and company details',
    keywords: ['company profile', 'tenant settings', 'business details'],
  },
  {
    id: 'admin-branches',
    label: 'Branches',
    category: 'Governance & Administration',
    submodule: 'Administration',
    to: '/admin/branches',
    anyOf: opens('org.manage'),
    description: 'Operating branch offices, regional codes, and managers',
    keywords: ['branch offices', 'locations', 'hubs', 'branch management'],
  },
  {
    id: 'admin-teams',
    label: 'Teams',
    category: 'Governance & Administration',
    submodule: 'Administration',
    to: '/admin/teams',
    anyOf: opens('team.manage'),
    description: 'Sales and operational teams and hierarchy',
    keywords: ['departments', 'squads', 'groups', 'team management'],
  },
  {
    id: 'admin-queues',
    label: 'Work queues',
    category: 'Governance & Administration',
    submodule: 'Administration',
    to: '/admin/queues',
    anyOf: opens('team.manage'),
    description: 'Routing queues and automated task allocation rules',
    keywords: ['distribution', 'work allocation', 'routing queues'],
  },
  {
    id: 'config',
    label: 'Configuration',
    category: 'Governance & Administration',
    to: '/config',
    anyOf: ['config.manage'],
    description: 'Global system configuration, flags, and operational parameters',
    keywords: ['system settings', 'feature flags', 'system parameters'],
  },
  {
    id: 'audit',
    label: 'Audit',
    category: 'Governance & Administration',
    to: '/audit',
    anyOf: ['audit.read', 'audit.export_evidence', 'config.manage'],
    description: 'Tamper-evident audit log and compliance evidence exports',
    keywords: ['compliance log', 'audit trail', 'evidence export', 'history'],
  },
  {
    id: 'privacy',
    label: 'Privacy and consent',
    category: 'Governance & Administration',
    to: '/privacy',
    anyOf: ['audit.read', 'customer.read'],
    description: 'DPDP consent records, data access requests, and privacy policy',
    keywords: ['dpdp', 'consent management', 'gdpr', 'privacy dashboard'],
  },
  {
    id: 'account-security',
    label: 'Security',
    category: 'Governance & Administration',
    to: '/account/security',
    description: 'MFA setup, authenticator devices, and password settings',
    keywords: ['totp', '2fa', 'mfa', 'password', 'user security'],
  },
  {
    id: 'integrations',
    label: 'Integrations',
    category: 'Governance & Administration',
    to: '/integrations',
    anyOf: ['integration.read', 'integration.manage', 'config.manage'],
    description: 'Banking partner APIs, document OCR, bureaus, and external webhooks',
    keywords: ['webhooks', 'api connectors', 'third party services'],
  },
  {
    id: 'lead-sources',
    label: 'Lead sources',
    category: 'Governance & Administration',
    to: '/settings/lead-sources',
    anyOf: ['integration.manage', 'integration.read'],
    description: 'Facebook, Google Ads and JustDial lead forms: webhook URL, secret and field mapping',
    keywords: ['facebook', 'google ads', 'justdial', 'webhook', 'lead capture', 'lead score'],
  },
  {
    id: 'telephony',
    label: 'Telephony',
    category: 'Governance & Administration',
    to: '/settings/telephony',
    anyOf: ['settings.manage', 'config.manage'],
    description: 'The phone each user takes calls on when they press Call on a lead or customer',
    keywords: ['dialler', 'dialer', 'click to call', 'exotel', 'agent number', 'call recording'],
  },
  {
    id: 'partner-portal',
    label: 'Partner portal',
    category: 'Governance & Administration',
    to: '/settings/partner-portal',
    anyOf: ['partner_portal.manage'],
    description: 'Switch the partner portal on or off for your connectors and choose which sections they see',
    keywords: ['connector portal', 'agents', 'referral', 'switch off portal', 'sub-dsa'],
  },
  {
    id: 'import-export',
    label: 'Import and export',
    category: 'Governance & Administration',
    submodule: 'Administration',
    to: '/admin/import-export',
    anyOf: ['import.run', 'export.run'],
    description: 'Bulk CSV data import, validation, and historical export runs',
    keywords: ['bulk upload', 'csv import', 'data export', 'batch import'],
  },
  {
    id: 'platform-admin',
    label: 'Platform Console',
    category: 'Governance & Administration',
    to: '/platform-admin',
    anyOf: ['platform.console'],
    description: 'Tenant management, platform feature flags, and global operations',
    keywords: ['platform console', 'tenants', 'superadmin', 'platform operator'],
  },
];

/**
 * Filter all main modules and submodules strictly by RBAC permissions and realm.
 * Guarantees that only screens the user is authorized to reach appear in suggestions.
 */
export function getSearchableItems(
  isAdmin: boolean,
  can: (code: string) => boolean = () => false,
  platformRealm = false,
  connectorLogin = false,
  disabledModules: readonly string[] = [],
): SearchableItem[] {
  // A connector portal login searches the portal only (see CONNECTOR_LOGIN_GROUPS).
  if (connectorLogin) {
    return [
      { id: 'connector-portal', label: 'Connector Portal', category: 'Partner', to: '/connector-portal' },
      {
        id: 'connector-statements',
        label: 'Commission statements',
        category: 'Partner',
        to: '/connector-portal/statements',
      },
      { id: 'connector-disputes', label: 'Disputes', category: 'Partner', to: '/connector-portal/disputes' },
      { id: 'profile-settings', label: 'Profile settings', category: 'Account', to: '/account/profile' },
    ];
  }
  return ALL_SEARCHABLE_ITEMS.filter((item) => {
    // 1. Platform realm isolation
    if (platformRealm) {
      return (
        item.to === '/' ||
        item.to === '/account/security' ||
        (item.to === '/platform-admin' && can('platform.console'))
      );
    }

    // 2. Customer realm: NEVER show platform console
    if (item.to === '/platform-admin') {
      return false;
    }

    // 3. Admin-only check
    if (item.adminOnly && !isAdmin) {
      return false;
    }

    // 4. The route rule decides (permissions, module entitlement). The item's own anyOf is not consulted: it was a second copy of the
    // rule that drifted from NAV_GROUPS, and it could only hide what the guard allows.
    return routeAllowed(item.to, can, platformRealm, disabledModules);
  });
}

/**
 * Search and rank suggestions by relevance based on query.
 */
export function searchSuggestions(items: SearchableItem[], query: string): SearchableItem[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return items.slice(0, 8); // top suggestions when empty

  return items
    .map((item) => {
      let score = 0;
      const labelLower = item.label.toLowerCase();
      const submoduleLower = item.submodule ? item.submodule.toLowerCase() : '';
      const categoryLower = item.category.toLowerCase();
      const descLower = item.description ? item.description.toLowerCase() : '';

      // Exact title match gets highest score
      if (labelLower === clean) score += 100;
      else if (labelLower.startsWith(clean)) score += 60;
      else if (labelLower.includes(clean)) score += 40;

      // Submodule match
      if (submoduleLower && submoduleLower.includes(clean)) score += 30;

      // Category match
      if (categoryLower.startsWith(clean)) score += 20;
      else if (categoryLower.includes(clean)) score += 10;

      // Keywords match
      if (item.keywords?.some((k) => k.toLowerCase().includes(clean))) score += 25;

      // Description match
      if (descLower.includes(clean)) score += 10;

      return { item, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

export type ActionId =
  // Leads
  | 'lead.create'
  | 'lead.update'
  | 'lead.assign'
  | 'lead.reopen'
  | 'lead.convert'
  | 'lead.qualify'
  | 'lead.merge'
  | 'lead.archive'
  // Lender cases
  | 'lender_case.submit'
  | 'lender_case.update_status'
  | 'lender_case.package'
  // Verifications & Documents
  | 'verification.create'
  | 'verification.update'
  | 'verification.perform'
  | 'verification.complete'
  | 'document.review'
  | 'document.upload'
  | 'share.create'
  // Business Rules
  | 'rule.author'
  | 'rule.approve'
  | 'rule.publish'
  | 'rule.suspend'
  | 'rule.simulate'
  // Sanctions & Disbursements
  | 'sanction.record'
  | 'disbursement.record'
  | 'disbursement.verify'
  | 'disbursement.exception_approve'
  // Connectors
  | 'connector.manage'
  | 'partner_portal.manage'
  | 'partner_signup.approve'
  | 'connector.attribution_change'
  | 'connector.bank_change_approve'
  | 'connector.dispute_resolve'
  // Finance & Payouts
  | 'finance.reconcile'
  | 'finance.period_close'
  | 'payout.request'
  | 'payout.approve'
  | 'payout.record_payment'
  | 'commission.plan.edit'
  | 'commission.plan.approve'
  | 'commission.calculate'
  | 'invoice.manage'
  // Tasks & Applications
  | 'task.create'
  | 'task.update'
  | 'application.create'
  | 'application.review'
  // Customers & Complaints
  | 'customer.create'
  | 'customer.update'
  | 'customer.reveal_sensitive'
  | 'consent.record'
  | 'complaint.create'
  | 'complaint.manage'
  | 'attendance.manage'
  // Administration & Platform
  | 'user.manage'
  | 'role.manage'
  | 'config.manage'
  | 'lender.manage'
  | 'product.manage'
  | 'import.run'
  | 'export.run'
  | 'audit.export_evidence'
  | 'audit.seal'
  | 'target.manage'
  | 'message.send'
  // Sub-permissions (M-098): the actions whose buttons used to check the broader code
  | 'user.invite'
  | 'user.offboard'
  | 'payout.disburse'
  | 'connector.bank_account_manage'
  | 'connector.agreement_manage'
  | 'connector.portal_user_manage'
  | 'org.manage'
  | 'team.manage'
  | 'settings.manage'
  | 'message_template.manage';

/**
 * Standard mapping from Action IDs to the permission codes required to execute them.
 * Evaluated with anyOf semantics (holding ANY of the listed permissions authorizes the action).
 */
export const ACTION_RULES: Record<ActionId, string[]> = {
  // Leads
  'lead.create': ['lead.create'],
  'lead.update': ['lead.update'],
  'lead.assign': ['lead.assign'],
  'lead.reopen': ['lead.reopen', 'lead.update'], // fallback to lead.update supported
  // Converting a lead creates an application: the API gates it with application.create (lead.convert is not a permission).
  'lead.convert': ['application.create'],
  'lead.qualify': ['lead.qualify'],
  'lead.merge': ['lead.merge'],
  'lead.archive': ['lead.archive'],

  // Lender cases
  'lender_case.submit': ['lender_case.submit'],
  'lender_case.update_status': ['lender_case.update_status'],
  'lender_case.package': ['lender_case.submit', 'application.read'],

  // Verifications & Documents
  'verification.create': ['verification.create'],
  // Each action asks for its own permission. document.review (accept or reject a checklist document) is not verification.perform
  // (record a check), so holding one no longer shows the other's buttons.
  'verification.update': ['verification.update', 'verification.perform'],
  'verification.perform': ['verification.perform'],
  'verification.complete': ['verification.complete'],
  'document.review': ['document.review'],
  'document.upload': ['document.upload'],
  'share.create': ['share.create'],

  // Business Rules
  'rule.author': ['rule.author'],
  'rule.approve': ['rule.approve'],
  'rule.publish': ['rule.publish'],
  'rule.suspend': ['rule.suspend'],
  'rule.simulate': ['rule.simulate'],

  // Sanctions & Disbursements
  'sanction.record': ['sanction.record'],
  'disbursement.record': ['disbursement.record'],
  'disbursement.verify': ['disbursement.verify'],
  'disbursement.exception_approve': ['disbursement.exception_approve'],

  // Connectors
  'connector.manage': ['connector.manage'],
  // F-09: the DSA owner's switch for the partner portal, and the approval of partner sign-ups.
  'partner_portal.manage': ['partner_portal.manage'],
  'partner_signup.approve': ['partner_signup.approve'],
  // The API checks each of these three on its own, so connector.manage is not a way to a button it would refuse.
  'connector.attribution_change': ['connector.attribution_change'],
  'connector.bank_change_approve': ['connector.bank_change_approve'],
  'connector.dispute_resolve': ['connector.dispute_resolve'],
  'connector.bank_account_manage': opens('connector.bank_account_manage'),
  'connector.agreement_manage': opens('connector.agreement_manage'),
  'connector.portal_user_manage': opens('connector.portal_user_manage'),

  // Finance & Payouts
  'finance.reconcile': ['finance.reconcile'],
  'finance.period_close': ['finance.period_close'],
  'payout.request': ['payout.request'],
  'payout.approve': ['payout.approve'],
  'payout.record_payment': ['payout.record_payment'],
  'commission.plan.edit': ['commission.plan.edit'],
  'commission.plan.approve': ['commission.plan.approve'],
  'commission.calculate': ['commission.calculate', 'finance.view'],
  'invoice.manage': ['invoice.manage'],

  // Tasks & Applications
  'task.create': ['task.create'],
  'task.update': ['task.update'],
  'application.create': ['application.create'],
  'application.review': ['application.review'],

  // Customers & Complaints
  'customer.create': ['customer.create'],
  'customer.update': ['customer.update'],
  'customer.reveal_sensitive': ['customer.reveal_sensitive'],
  'consent.record': ['consent.record'],
  'complaint.create': ['complaint.create'],
  'complaint.manage': ['complaint.manage'],
  'attendance.manage': ['attendance.manage'],

  // Administration & Platform
  'user.manage': ['user.manage'],
  'role.manage': ['role.manage', 'user.manage'],
  'config.manage': ['config.manage'],
  'lender.manage': ['lender.manage', 'config.manage'],
  'product.manage': ['product.manage', 'config.manage'],
  'import.run': ['import.run'],
  'export.run': ['export.run'],
  'audit.export_evidence': ['audit.export_evidence'],
  'audit.seal': ['audit.seal'],
  'target.manage': ['target.manage'],
  'message.send': ['message.send'],
  'message_template.manage': opens('message_template.manage'),
  'user.invite': opens('user.invite'),
  'user.offboard': opens('user.offboard'),
  'payout.disburse': opens('payout.disburse'),
  'org.manage': opens('org.manage'),
  'team.manage': opens('team.manage'),
  'settings.manage': opens('settings.manage'),
};

/**
 * Checks whether a user holding a given permission tester can perform an action.
 * Evaluates anyOf semantics against ACTION_RULES, or falls back to testing the code directly.
 */
export function canPerformAction(action: ActionId | string, can: (code: string) => boolean): boolean {
  const allowedCodes = (ACTION_RULES as Record<string, string[]>)[action];
  if (!allowedCodes || allowedCodes.length === 0) {
    return can(action);
  }
  return allowedCodes.some((code) => can(code));
}

export interface SettingsItem {
  id: string;
  label: string;
  category: string;
  to: string;
  description: string;
  iconName: string;
  anyOf?: string[];
  adminOnly?: boolean;
  platformOnly?: boolean;
}

export interface SettingsCategory {
  id: string;
  title: string;
  description: string;
  iconName: string;
  items: SettingsItem[];
}

export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  {
    id: 'org',
    title: 'Organization & Structure',
    description: 'Manage legal entity profile, branch networks, operational teams, and distribution queues',
    iconName: 'BusinessIcon',
    items: [
      {
        id: 'admin-org',
        label: 'Organisation profile',
        category: 'Organization',
        to: '/admin/organisation',
        description: 'Legal name, business type, data region and time zone',
        iconName: 'BusinessIcon',
        anyOf: opens('org.manage'),
      },
      {
        id: 'admin-branches',
        label: 'Branches',
        category: 'Organization',
        to: '/admin/branches',
        description: 'Operating branch offices, regional codes, city locations & branch managers',
        iconName: 'BusinessIcon',
        anyOf: opens('org.manage'),
      },
      {
        id: 'admin-teams',
        label: 'Teams',
        category: 'Organization',
        to: '/admin/teams',
        description: 'Sales and operations teams, reporting hierarchies & team lead assignments',
        iconName: 'PeopleIcon',
        anyOf: opens('team.manage'),
      },
      {
        id: 'admin-queues',
        label: 'Work queues',
        category: 'Organization',
        to: '/admin/queues',
        description: 'Automated lead routing, task allocation queues & assignment rules',
        iconName: 'AssignmentIcon',
        anyOf: opens('team.manage'),
      },
    ],
  },
  {
    id: 'access',
    title: 'Users & Access Control',
    description: 'Manage employee accounts, directory status, role permissions, and authorization matrix',
    iconName: 'PeopleIcon',
    items: [
      {
        id: 'users',
        label: 'Users & Directory',
        category: 'Users & Access',
        to: '/users',
        description: 'Staff directory, user activation status, branch assignments & login credentials',
        iconName: 'PeopleIcon',
        anyOf: ['user.manage'],
      },
      {
        id: 'roles',
        label: 'Roles and permissions',
        category: 'Users & Access',
        to: '/roles',
        description: 'Predefined and custom role definitions, permission scopes & access policies',
        iconName: 'AdminPanelSettingsIcon',
        anyOf: ['user.manage', 'role.manage'],
      },
      {
        id: 'permissions',
        label: 'Permissions Matrix',
        category: 'Users & Access',
        to: '/permissions',
        description: 'Granular system security permission catalog and role capability matrix',
        iconName: 'ChecklistIcon',
        anyOf: ['user.manage', 'role.manage'],
      },
    ],
  },
  {
    id: 'system',
    title: 'System & Integrations',
    description: 'Configure operational parameters, API keys, webhooks, third-party connectors & data jobs',
    iconName: 'HubIcon',
    items: [
      {
        id: 'config',
        label: 'Settings and time limits',
        category: 'System & Integration',
        to: '/config',
        description:
          'Global system configuration, operational thresholds, time limit policies & feature flags',
        iconName: 'SettingsIcon',
        anyOf: ['config.manage'],
      },
      {
        id: 'support-desk',
        label: 'Support desk',
        category: 'System & Integration',
        to: '/support-desk',
        description: 'Staff support tickets, their causes and time limits',
        iconName: 'AdminPanelSettingsIcon',
        anyOf: ['support_ticket.manage'],
      },
      {
        id: 'integrations',
        label: 'Integrations',
        category: 'System & Integration',
        to: '/integrations',
        description: 'Third-party API connectors, webhook event dispatchers & partner platforms',
        iconName: 'HubIcon',
        anyOf: ['integration.read', 'integration.manage', 'config.manage'],
      },
      {
        id: 'admin-import-export',
        label: 'Data Import & Export',
        category: 'System & Integration',
        to: '/admin/import-export',
        description: 'Bulk data migration, CSV file uploads, templates and system export records',
        iconName: 'DownloadIcon',
        anyOf: ['import.run', 'export.run'],
      },
    ],
  },
  {
    id: 'compliance',
    title: 'Compliance & Security',
    description: 'See activity history and consent records',
    iconName: 'ShieldIcon',
    items: [
      {
        id: 'audit',
        label: 'Audit Trail',
        category: 'Compliance & Security',
        to: '/audit',
        description: 'Permanent history of who did what, and evidence export',
        iconName: 'DescriptionIcon',
        anyOf: ['audit.read', 'audit.export_evidence', 'config.manage'],
      },
      {
        id: 'privacy',
        label: 'Privacy & Consent',
        category: 'Compliance & Security',
        to: '/privacy',
        description: 'Customer data consent history, DPDP compliance logs & data subject records',
        iconName: 'VerifiedUserIcon',
        anyOf: ['audit.read', 'customer.read'],
      },
    ],
  },
  {
    id: 'account',
    title: 'My Account & Preferences',
    description: 'Manage personal login security, password changes, and multi-factor authentication (MFA)',
    iconName: 'LockIcon',
    items: [
      {
        id: 'account-security',
        label: 'Account Security & MFA',
        category: 'My Account',
        to: '/account/security',
        description: 'Change login password, configure authenticator app MFA & active session security',
        iconName: 'LockIcon',
      },
    ],
  },
  {
    id: 'platform',
    title: 'Platform Operator',
    description: 'System-wide tenant administration, feature flags, support sessions & telemetry',
    iconName: 'AdminPanelSettingsIcon',
    items: [
      {
        id: 'platform-console',
        label: 'Platform Console',
        category: 'Platform Operator',
        to: '/platform-admin',
        description: 'Multi-tenant infrastructure health, global feature flags & support access',
        iconName: 'AdminPanelSettingsIcon',
        anyOf: ['platform.console'],
        platformOnly: true,
      },
    ],
  },
];

export function visibleSettings(
  isAdmin: boolean,
  can: (code: string) => boolean = () => false,
  platformRealm = false,
  disabledModules: readonly string[] = [],
): SettingsCategory[] {
  return SETTINGS_CATEGORIES.map((cat) => ({
    ...cat,
    items: cat.items.filter((item) => {
      if (item.platformOnly && !platformRealm) return false;
      if (!item.platformOnly && platformRealm && item.to !== '/account/security') return false;
      if (item.adminOnly && !isAdmin && !platformRealm) return false;
      // The route rule decides, like the sidebar and the guard. The item's own anyOf is kept for the platform-only cards, which have no
      // route rule of their own, and for any path no rule covers.
      if (!item.platformOnly && ruleFor(item.to))
        return routeAllowed(item.to, can, platformRealm, disabledModules);
      if (item.anyOf && !item.anyOf.some(can)) return false;
      return true;
    }),
  })).filter((cat) => cat.items.length > 0);
}
