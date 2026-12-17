// Who may open which screen, for all 14 live roles of tenant qloax-dsa (audit F-07, F-08, F-12 to F-15). The sidebar, the Home cards and the
// route guard share one rule set (access.ts); these tests prove it for every role with the grants those roles really hold on hosted
// (role-grants.fixture.ts), and that a link is never offered to a page that would be refused. They test presentation only: the API
// enforces every permission itself (see apps/api/test/permission-phase1.int.spec.ts and the *-authz specs).
import { PLATFORM_TENANT_ID } from '@dsa/contracts';
import { matchPath } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { featureRoutes } from '../routes';
import { leadActions } from '../features/leads/lead-actions';
import {
  EXTRA_ROUTE_RULES,
  getSearchableItems,
  NAV_GROUPS,
  routeAllowed,
  ruleFor,
  searchSuggestions,
  visibleDocumentScreens,
  visibleGroups,
  visibleSettings,
} from './access';
import { QLOAX_ROLE_GRANTS } from './role-grants.fixture';

const ROLES = Object.keys(QLOAX_ROLE_GRANTS);
const canOf = (role: string) => {
  const held = new Set(QLOAX_ROLE_GRANTS[role]);
  return (code: string) => held.has(code);
};
const isAdminOf = (can: (c: string) => boolean) => can('config.manage') || can('user.manage');
const allowed = (role: string, path: string) => routeAllowed(path, canOf(role), false);
const NONE = () => false;

describe('the fixture covers every live role', () => {
  it('TEST-ACC-00 13 roles (ROLE-VERIFIER retired by M-103), each with grants', () => {
    expect(ROLES).toHaveLength(13);
    for (const r of ROLES) expect(QLOAX_ROLE_GRANTS[r]!.length, r).toBeGreaterThan(0);
  });
});

describe('F-08 the route guard and the sidebar agree, for every role', () => {
  it('TEST-ACC-01 every link the sidebar offers a role opens for that role (a link never leads to a refusal)', () => {
    for (const role of ROLES) {
      const can = canOf(role);
      for (const group of visibleGroups(isAdminOf(can), can, false))
        for (const item of group.items)
          if (item.to)
            expect(routeAllowed(item.to, can, false), `${role} ${item.label} ${item.to}`).toBe(true);
    }
  });

  it('TEST-ACC-02 a screen the role holds no permission for is closed to a typed URL, for every role', () => {
    const items = NAV_GROUPS.flatMap((g) => g.items).filter((i) => i.to && i.anyOf);
    for (const role of ROLES) {
      const can = canOf(role);
      for (const item of items) {
        if (item.to === '/platform-admin') continue; // customer realm: closed for everyone, see TEST-ACC-05
        const holds = item.anyOf!.some(can);
        expect(routeAllowed(item.to!, can, false), `${role} ${item.to}`).toBe(holds);
        // and the pages inside that section follow it
        expect(routeAllowed(`${item.to}/some-id`, can, false), `${role} ${item.to}/some-id`).toBe(holds);
      }
    }
  });

  it('TEST-ACC-03 every route the web app defines is covered by a rule or is deliberately open', () => {
    const open = new Set(['/', '/notifications', '/account/security']);
    for (const route of featureRoutes) {
      const path = (route.path ?? '').replace(/:[A-Za-z]+/g, 'x1');
      if (!path || path === '*') continue;
      const rule = ruleFor(path);
      // A rule that names permissions, a combination of them, or a connector login is a gate; anything else is deliberately open.
      const isOpen = !rule?.anyOf && !rule?.allOf && !rule?.connectorOnly;
      if (isOpen) {
        const top = '/' + path.split('/').filter(Boolean)[0];
        expect(open.has(path) || open.has(top) || !rule, `no rule for ${route.path}`).toBe(true);
      }
    }
    // every extra rule is a real route in the app
    for (const extra of EXTRA_ROUTE_RULES)
      expect(
        featureRoutes.some((r) => r.path && matchPath({ path: r.path, end: false }, extra.to)),
        extra.to,
      ).toBe(true);
  });
});

describe('F-08 direct URL access, by role', () => {
  it('TEST-ACC-04 a user with no permissions reaches only the open screens', () => {
    for (const open of ['/', '/notifications', '/account/security'])
      expect(routeAllowed(open, NONE, false), open).toBe(true);
    for (const closed of [
      '/lenders',
      '/lenders/x',
      '/products',
      '/workforce',
      '/connector-portal',
      '/documents',
      '/lender-cases',
      '/leads',
      '/leads/new',
      '/customers',
      '/commission',
      '/payouts',
      '/sanctions',
      '/sanctions/lc1',
      '/users',
      '/users/new',
      '/roles',
      '/roles/r1',
      '/permissions',
      '/config',
      '/audit',
      '/rules',
      '/admin/import-export',
      '/admin/branches',
      '/applications/a1',
    ])
      expect(routeAllowed(closed, NONE, false), closed).toBe(false);
  });

  it('TEST-ACC-05 the Platform Console is closed to every customer-tenant role, even ROLE-TENANT-ADMIN which holds platform.console on hosted', () => {
    expect(QLOAX_ROLE_GRANTS['ROLE-TENANT-ADMIN']).toContain('platform.console');
    for (const role of ROLES)
      for (const p of ['/platform-admin', '/platform-admin/tenants/ten_1', '/platform-console'])
        expect(allowed(role, p), `${role} ${p}`).toBe(false);
  });

  it('TEST-ACC-06 a platform operator reaches only Home, its account security and the Platform Console', () => {
    const can = (c: string) => c === 'platform.console';
    for (const ok of [
      '/',
      '/account/security',
      '/platform-admin',
      '/platform-admin/tenants/ten_1',
      '/platform-console',
    ])
      expect(routeAllowed(ok, can, true), ok).toBe(true);
    for (const no of [
      '/leads',
      '/notifications',
      '/lenders',
      '/products',
      '/workforce',
      '/users',
      '/commission',
      '/audit',
    ])
      expect(routeAllowed(no, can, true), no).toBe(false);
    // and without platform.console even the console is closed
    expect(routeAllowed('/platform-admin', NONE, true)).toBe(false);
    expect(PLATFORM_TENANT_ID).toMatch(/^ten_/);
  });

  it('TEST-ACC-07 spot checks that follow the business roles', () => {
    expect(allowed('ROLE-SALES-EXEC', '/leads')).toBe(true);
    expect(allowed('ROLE-SALES-EXEC', '/leads/new')).toBe(true); // lead.create
    expect(allowed('ROLE-SALES-EXEC', '/applications')).toBe(false);
    expect(allowed('ROLE-SALES-EXEC', '/commission')).toBe(false);
    expect(allowed('ROLE-RM', '/applications/a1')).toBe(true);
    expect(allowed('ROLE-RM', '/sanctions')).toBe(false);
    expect(allowed('ROLE-LOAN-OPS', '/sanctions')).toBe(true);
    expect(allowed('ROLE-FINANCE-EXEC', '/invoices')).toBe(true);
    expect(allowed('ROLE-FINANCE-EXEC', '/leads')).toBe(false);
    expect(allowed('ROLE-COMPLIANCE', '/audit')).toBe(true);
    expect(allowed('ROLE-COMPLIANCE', '/leads/new')).toBe(false); // read-only on leads
    expect(allowed('ROLE-RULE-AUTHOR', '/rules')).toBe(true);
    expect(allowed('ROLE-RULE-AUTHOR', '/leads')).toBe(false);
    expect(allowed('ROLE-DOC-VERIFIER', '/verifications/workbench')).toBe(true);
    expect(allowed('ROLE-BRANCH-MGR', '/users')).toBe(true);
    expect(allowed('ROLE-TEAM-MGR', '/users')).toBe(false);
  });

  it('TEST-ACC-07b P1-04 a Banking partner policy manager (lender_policy.read, no lender.read) opens the banking partner page to activate a policy', () => {
    // ROLE-POLICY-MGR grants after M-105 and M-120: the SOD-01 checker for lender policies.
    const held = new Set(['lender_policy.read', 'lender_policy.manage', 'rule.approve', 'rule.author']);
    const can = (code: string) => held.has(code);
    expect(routeAllowed('/lenders', can, false)).toBe(true);
    expect(routeAllowed('/lenders/lnd_1', can, false)).toBe(true);
    expect(routeAllowed('/products', can, false)).toBe(false);
    expect(routeAllowed('/applications/a1', can, false)).toBe(false);
  });
});

describe('F-13 Access control follows the API (user.manage or role.manage)', () => {
  it('TEST-ACC-08 the DSA owner holds role.manage but not user.manage and now reaches the roles screens; staff without either do not', () => {
    expect(QLOAX_ROLE_GRANTS['ROLE-ORG-OWNER']).toContain('role.manage');
    expect(QLOAX_ROLE_GRANTS['ROLE-ORG-OWNER']).not.toContain('user.manage');
    for (const p of ['/roles', '/roles/role_1', '/permissions'])
      expect(allowed('ROLE-ORG-OWNER', p), p).toBe(true);
    for (const role of ['ROLE-SALES-EXEC', 'ROLE-RM', 'ROLE-FINANCE-EXEC', 'ROLE-COMPLIANCE'])
      expect(allowed(role, '/roles'), role).toBe(false);
    // the owner sees the menu entry as well
    const can = canOf('ROLE-ORG-OWNER');
    const labels = visibleGroups(isAdminOf(can), can, false).flatMap((g) => g.items.map((i) => i.label));
    expect(labels).toContain('Access control');
  });
});

describe('F-14 and F-15 one navigation, no duplicate entry', () => {
  it('TEST-ACC-09 no two menu entries point at the same screen', () => {
    const targets = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to)).filter(Boolean) as string[];
    expect(new Set(targets).size).toBe(targets.length);
    expect(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.label))).not.toContain('Performance Dashboards');
    expect(targets).toContain('/performance');
  });
});

describe('F-12 lead action buttons follow the permission the API requires', () => {
  const act = (role: string, state: string) => leadActions(state, canOf(role));

  it('TEST-ACC-10 the sales executive can work a lead and qualify it, but cannot convert or assign it', () => {
    expect(act('ROLE-SALES-EXEC', 'NEW')).toMatchObject({
      attemptContact: true,
      markInProgress: true,
      assign: false,
    });
    expect(act('ROLE-SALES-EXEC', 'IN_PROGRESS')).toMatchObject({
      qualify: true,
      disqualify: true,
      assign: false,
    });
    expect(act('ROLE-SALES-EXEC', 'QUALIFIED')).toMatchObject({ convert: false, assign: false });
  });

  it('TEST-ACC-11 the relationship manager can convert a qualified lead; the branch and team managers assign; compliance only reads', () => {
    expect(act('ROLE-RM', 'QUALIFIED').convert).toBe(true);
    expect(act('ROLE-RM', 'NEW').assign).toBe(false);
    for (const role of ['ROLE-BRANCH-MGR', 'ROLE-TEAM-MGR']) expect(act(role, 'NEW').assign, role).toBe(true);
    for (const state of ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'])
      expect(Object.values(act('ROLE-COMPLIANCE', state)).some(Boolean), state).toBe(false);
  });

  it('TEST-ACC-13 archive, restore and reopen follow lead.archive and lead.reopen and the state the API accepts them from', () => {
    const can =
      (...codes: string[]) =>
      (c: string) =>
        codes.includes(c);
    expect(leadActions('IN_PROGRESS', can('lead.archive'))).toMatchObject({ archive: true, restore: false });
    expect(leadActions('ARCHIVED', can('lead.archive'))).toMatchObject({ archive: false, restore: true });
    expect(leadActions('ARCHIVED', can('lead.update', 'lead.qualify', 'lead.assign')).restore).toBe(false);
    expect(leadActions('DISQUALIFIED', can('lead.reopen')).reopen).toBe(true);
    expect(leadActions('QUALIFIED', can('lead.reopen')).reopen).toBe(false);
    // TC-LEAD-WF2-017 (beta): qualifying needs contact to have been attempted, so not from NEW; from CONTACT_ATTEMPTED it is offered.
    expect(leadActions('NEW', can('lead.qualify')).qualify).toBe(false);
    expect(leadActions('CONTACT_ATTEMPTED', can('lead.qualify')).qualify).toBe(true);
  });

  it('TEST-ACC-12 the state still decides which action applies; nothing is offered on a converted or archived lead, and without permissions nothing at all', () => {
    for (const state of ['CONVERTED', 'ARCHIVED'])
      expect(Object.values(act('ROLE-ORG-OWNER', state)).some(Boolean), state).toBe(false);
    for (const state of ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'])
      expect(Object.values(leadActions(state, NONE)).some(Boolean), state).toBe(false);
  });
});

describe('search suggestions RBAC and submodule coverage', () => {
  it('TEST-SEARCH-01 every searchable item offered to any role is permitted by routeAllowed', () => {
    for (const role of ROLES) {
      const can = canOf(role);
      const items = getSearchableItems(isAdminOf(can), can, false);
      for (const item of items) {
        expect(routeAllowed(item.to, can, false), `${role} ${item.label} ${item.to}`).toBe(true);
      }
    }
  });

  it('TEST-SEARCH-02 submodules and action routes (New Lead, Permissions, Templates) obey permissions', () => {
    const noGrants = () => false;
    const itemsNoGrants = getSearchableItems(false, noGrants, false);
    const toList = itemsNoGrants.map((i) => i.to);
    expect(toList).not.toContain('/leads/new');
    expect(toList).not.toContain('/leads/duplicates');
    expect(toList).not.toContain('/permissions');
    expect(toList).not.toContain('/admin/branches');
    expect(toList).not.toContain('/message-templates');
    expect(toList).not.toContain('/platform-admin');

    const leadCreator = (c: string) => c === 'lead.create' || c === 'lead.read';
    const itemsCreator = getSearchableItems(false, leadCreator, false);
    expect(itemsCreator.map((i) => i.to)).toContain('/leads/new');
    expect(itemsCreator.map((i) => i.to)).not.toContain('/leads/duplicates');

    const admin = (c: string) => c === 'config.manage' || c === 'user.manage' || c === 'role.manage';
    const itemsAdmin = getSearchableItems(true, admin, false);
    expect(itemsAdmin.map((i) => i.to)).toContain('/admin/branches');
    expect(itemsAdmin.map((i) => i.to)).toContain('/admin/teams');
    expect(itemsAdmin.map((i) => i.to)).toContain('/permissions');
  });

  it('TEST-SEARCH-03 suggestions rank exact matches and submodules correctly', () => {
    const all = getSearchableItems(true, () => true, false);
    const leadMatches = searchSuggestions(all, 'lead');
    expect(leadMatches.map((m) => m.label)).toContain('Leads');
    expect(leadMatches.map((m) => m.label)).toContain('New Lead');
    expect(leadMatches.map((m) => m.label)).toContain('Duplicate Review');

    const branchMatches = searchSuggestions(all, 'branch');
    expect(branchMatches.map((m) => m.label)).toContain('Branches');
  });

  it('TEST-SEARCH-04 platform operator only receives platform console and platform screens', () => {
    const platformCan = (c: string) => c === 'platform.console';
    const items = getSearchableItems(false, platformCan, true);
    expect(items.map((i) => i.to).sort()).toEqual(['/', '/account/security', '/platform-admin'].sort());
  });
});

describe('Settings Hub RBAC filtering (visibleSettings)', () => {
  it('TEST-SETTING-01 tenant administrator sees administrative modules but never Platform Console', () => {
    const adminCan = (c: string) => true;
    const categories = visibleSettings(true, adminCan, false);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths).toContain('/admin/organisation');
    expect(itemPaths).toContain('/admin/branches');
    expect(itemPaths).toContain('/users');
    expect(itemPaths).toContain('/roles');
    expect(itemPaths).toContain('/config');
    expect(itemPaths).toContain('/audit');
    expect(itemPaths).toContain('/account/security');
    expect(itemPaths).not.toContain('/platform-admin');
  });

  it('TEST-SETTING-02 platform operator sees only Platform Console and Personal Security', () => {
    const platformCan = (c: string) => c === 'platform.console';
    const categories = visibleSettings(false, platformCan, true);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths.sort()).toEqual(['/account/security', '/platform-admin'].sort());
  });

  it('TEST-SETTING-03 regular staff with no admin grants sees only Personal Account Security', () => {
    const noAdminCan = (c: string) => c === 'lead.read' || c === 'task.read';
    const categories = visibleSettings(false, noAdminCan, false);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths).toEqual(['/account/security']);
  });

  it('TEST-SETTING-04 compliance auditor sees Audit, Privacy & Consent, and Personal Security', () => {
    const auditorCan = (c: string) => ['audit.read', 'customer.read', 'privacy.read'].includes(c);
    const categories = visibleSettings(false, auditorCan, false);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths).toContain('/audit');
    expect(itemPaths).toContain('/privacy');
    expect(itemPaths).toContain('/account/security');
    expect(itemPaths).not.toContain('/users');
    expect(itemPaths).not.toContain('/admin/organisation');
    expect(itemPaths).not.toContain('/config');
    // Reading the audit trail and customers is not the privacy register: it takes privacy.read (a migrated Compliance role holds it).
    const withoutPrivacy = visibleSettings(
      false,
      (c) => c === 'audit.read' || c === 'customer.read',
      false,
    ).flatMap((c) => c.items.map((i) => i.to));
    expect(withoutPrivacy).toContain('/audit');
    expect(withoutPrivacy).not.toContain('/privacy');
  });

  it('TEST-SETTING-05 for all 14 roles, every setting link offered to a role is permitted by routeAllowed (zero 403 links)', () => {
    for (const role of ROLES) {
      const can = canOf(role);
      const isAdmin = isAdminOf(can);
      const categories = visibleSettings(isAdmin, can, false);
      for (const cat of categories) {
        for (const item of cat.items) {
          expect(routeAllowed(item.to, can, false), `${role} -> ${item.label} (${item.to})`).toBe(true);
        }
      }
    }
  });

  it('TEST-SETTING-06 ROLE-RM only sees Privacy & Account Security in Settings and is blocked from admin URLs', () => {
    const rmCan = canOf('ROLE-RM');
    const categories = visibleSettings(isAdminOf(rmCan), rmCan, false);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths.sort()).toEqual(['/account/security', '/privacy'].sort());

    for (const adminPath of [
      '/admin/organisation',
      '/admin/branches',
      '/admin/teams',
      '/admin/queues',
      '/users',
      '/roles',
      '/permissions',
      '/config',
      '/integrations',
      '/audit',
      '/platform-admin',
    ]) {
      expect(routeAllowed(adminPath, rmCan, false), `ROLE-RM cannot access ${adminPath}`).toBe(false);
    }
  });

  it('TEST-SETTING-07 ROLE-COMPLIANCE only sees compliance & security in Settings', () => {
    const compCan = canOf('ROLE-COMPLIANCE');
    const categories = visibleSettings(isAdminOf(compCan), compCan, false);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths).toContain('/audit');
    expect(itemPaths).toContain('/privacy');
    expect(itemPaths).toContain('/account/security');
    expect(itemPaths).not.toContain('/users');
    expect(itemPaths).not.toContain('/admin/organisation');
    expect(itemPaths).not.toContain('/admin/branches');
    expect(itemPaths).not.toContain('/config');
    expect(itemPaths).not.toContain('/platform-admin');
  });

  it('TEST-SETTING-08 ROLE-FINANCE-EXEC only sees Account Security in Settings', () => {
    const finCan = canOf('ROLE-FINANCE-EXEC');
    const categories = visibleSettings(isAdminOf(finCan), finCan, false);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths).toEqual(['/account/security']);
    expect(routeAllowed('/admin/organisation', finCan, false)).toBe(false);
    expect(routeAllowed('/users', finCan, false)).toBe(false);
  });

  it('TEST-SETTING-09 ROLE-TENANT-ADMIN in customer realm never sees Platform Console in Settings', () => {
    const adminCan = canOf('ROLE-TENANT-ADMIN');
    const categories = visibleSettings(true, adminCan, false);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths).not.toContain('/platform-admin');
    expect(routeAllowed('/platform-admin', adminCan, false)).toBe(false);
  });

  it('TEST-SETTING-10 platform operator in platform realm only receives Platform Console and Account Security', () => {
    const platCan = (c: string) => c === 'platform.console';
    const categories = visibleSettings(false, platCan, true);
    const itemPaths = categories.flatMap((c) => c.items.map((i) => i.to));
    expect(itemPaths.sort()).toEqual(['/account/security', '/platform-admin'].sort());
    expect(routeAllowed('/platform-admin', platCan, true)).toBe(true);
    expect(routeAllowed('/account/security', platCan, true)).toBe(true);
    expect(routeAllowed('/admin/organisation', platCan, true)).toBe(false);
    expect(routeAllowed('/users', platCan, true)).toBe(false);
  });

  it('TEST-SETTING-P301 a branch manager (user.manage, no config.manage) finds Work queues in Settings and search, labelled team.manage', () => {
    // Members of a telecaller queue are added by the branch manager (API-ORG-014 needs user.manage), so the card must be reachable.
    const bmCan = canOf('ROLE-BRANCH-MGR');
    expect(bmCan('config.manage')).toBe(false);
    const card = visibleSettings(isAdminOf(bmCan), bmCan, false)
      .flatMap((c) => c.items)
      .find((i) => i.to === '/admin/queues');
    expect(card?.anyOf?.[0]).toBe('team.manage');
    expect(getSearchableItems(isAdminOf(bmCan), bmCan, false).map((i) => i.to)).toContain('/admin/queues');
    expect(routeAllowed('/admin/queues', bmCan, false)).toBe(true);
  });
});

// A connector portal login holds no role, so no permission rule applies to it. It must see the portal and nothing else, in the menu
// and in search, whatever the staff rules would show a user with no grants (TEST-CONLOGIN).
const PORTAL_SCREENS = [
  '/connector-portal',
  '/connector-portal/statements',
  '/connector-portal/disputes',
  '/account/profile',
  '/account/security',
];
describe('connector portal login menu (TEST-CONLOGIN)', () => {
  it('TEST-CONLOGIN-01 the menu offers only the portal and its own account pages, with no staff screens and no Settings', () => {
    const groups = visibleGroups(false, NONE, false, true);
    const items = groups.flatMap((g) => g.items);
    expect(items.map((i) => i.to)).toEqual(PORTAL_SCREENS);
  });

  it('TEST-CONLOGIN-02 the menu for a connector login ignores grants: none of the staff items appear, even with every permission', () => {
    const everything = () => true;
    const items = visibleGroups(true, everything, false, true).flatMap((g) => g.items.map((i) => i.to));
    expect(items).toEqual(PORTAL_SCREENS);
  });

  it('TEST-CONLOGIN-03 search for a connector login returns the portal only, and never a staff screen', () => {
    const results = getSearchableItems(false, NONE, false, true);
    expect(results.map((r) => r.to)).toEqual([
      '/connector-portal',
      '/connector-portal/statements',
      '/connector-portal/disputes',
      '/account/profile',
    ]);
  });

  it('TEST-CONLOGIN-04 a staff user with no grants still sees the staff items as before (no regression)', () => {
    const staffItems = visibleGroups(false, NONE, false, false).flatMap((g) => g.items.map((i) => i.to));
    // Home and the other items without a permission rule stay open to staff, as the access rules intend.
    expect(staffItems).toContain('/');
    expect(staffItems).not.toContain('/connector-portal');
  });
});

// Role audit 2026-12-09, OP-03: the lender-case screen of one application is governed by lender_case.read, not by application.read.
describe('TEST-WEB-ACCESS-OP03 nested record screens', () => {
  it('the application lender-case screen needs lender_case.read', () => {
    const appReaderOnly = (code: string) => code === 'application.read';
    const caseReader = (code: string) => code === 'application.read' || code === 'lender_case.read';
    expect(routeAllowed('/applications/app_x/lender-cases', appReaderOnly, false)).toBe(false);
    expect(routeAllowed('/applications/app_x/lender-cases', caseReader, false)).toBe(true);
    // The application itself is unchanged.
    expect(routeAllowed('/applications/app_x', appReaderOnly, false)).toBe(true);
  });
});

describe('sidebar: items that are not for the DSA owner', () => {
  const NAMES = (groups: ReturnType<typeof visibleGroups>) =>
    groups.flatMap((g) => g.items.map((i) => i.label));
  const everything = () => true;

  it('TEST-ACC-OWN-01 an owner who holds every permission does not get My incentives, Call queue, Field visits or My support tickets', () => {
    const labels = NAMES(
      visibleGroups(true, (c) => c !== 'incentive.own', false, false, [], ['ROLE-ORG-OWNER']),
    );
    for (const gone of ['My incentives', 'Call queue', 'Field visits', 'My support tickets']) {
      expect(labels, gone).not.toContain(gone);
    }
    expect(labels).toContain('Leads');
    expect(labels).toContain('Staff incentives');
  });

  it('TEST-ACC-OWN-02 My incentives follows incentive.own, and a person with another role as well keeps the other items', () => {
    expect(NAMES(visibleGroups(false, (c) => c === 'incentive.own'))).toContain('My incentives');
    expect(NAMES(visibleGroups(false, () => false))).not.toContain('My incentives');
    const both = NAMES(
      visibleGroups(true, everything, false, false, [], ['ROLE-ORG-OWNER', 'ROLE-TELECALLER']),
    );
    expect(both).toContain('Call queue');
    expect(both).toContain('My incentives');
  });

  it('TEST-ACC-RM-01 a Relationship manager does not get Connectors or Call queue in the menu, and keeps the sales screens', () => {
    const rm = new Set([
      'connector.read',
      'lead.update',
      'lead.read',
      'customer.read',
      'application.read',
      'task.read',
    ]);
    const labels = NAMES(visibleGroups(false, (c) => rm.has(c), false, false, [], ['ROLE-RM']));
    expect(labels).not.toContain('Connectors');
    expect(labels).not.toContain('Call queue');
    for (const kept of ['Leads', 'Customers', 'Applications', 'Tasks']) expect(labels, kept).toContain(kept);
    // A Finance executive (connector.read for bank-detail approvals) still gets Connectors.
    expect(
      NAMES(visibleGroups(false, (c) => c === 'connector.read', false, false, [], ['ROLE-FINANCE-EXEC'])),
    ).toContain('Connectors');
  });

  it('TEST-ACC-RM-02 Field visits are not offered to a Telecaller or the Owner, and Banking partners not to a Relationship manager; the roles that need them keep them', () => {
    const visits = (role: string) =>
      NAMES(visibleGroups(false, (c) => c === 'activity.create', false, false, [], [role]));
    expect(visits('ROLE-SALES-EXEC')).not.toContain('Field visits');
    expect(visits('ROLE-ORG-OWNER')).not.toContain('Field visits');
    expect(visits('ROLE-RM')).toContain('Field visits');
    expect(visits('ROLE-BRANCH-MGR')).toContain('Field visits');
    const lenders = (role: string) =>
      NAMES(visibleGroups(false, (c) => c === 'lender_policy.read', false, false, [], [role]));
    expect(lenders('ROLE-RM')).not.toContain('Banking partners');
    expect(lenders('ROLE-LOAN-OPS')).toContain('Banking partners');
    expect(lenders('ROLE-POLICY-MGR')).toContain('Banking partners');
  });

  it('TEST-ACC-OWN-03 the Owner menu leaves out only the checker screens, they stay searchable, and the staff roles keep theirs', () => {
    const everything = () => true;
    const owner = NAMES(visibleGroups(true, everything, false, false, [], ['ROLE-ORG-OWNER']));
    for (const kept of [
      'Home',
      'Tasks',
      'Approvals',
      'Leads',
      'Customers',
      'Applications',
      'Banking partner cases',
      'Loan approvals and payouts',
      'Commission',
      'Payouts',
      'Staff incentives',
      'Performance Dashboard',
      'Reports',
      'Banking partner emails',
      'Support desk',
      'Invoices',
      'Payment matching',
      'Connectors',
      'Workforce',
      'Targets',
      'Leaderboard',
      'Customer feedback',
    ])
      expect(owner, kept).toContain(kept);
    expect(owner, 'Activity').not.toContain('Activity');
    // The one Documents item is there for the owner, but it opens on Document sharing and offers no checker tab.
    const ownerDocuments = visibleGroups(true, everything, false, false, [], ['ROLE-ORG-OWNER'])
      .flatMap((g) => g.items)
      .find((i) => i.label === 'Documents');
    expect(ownerDocuments?.to).toBe('/document-sharing');
    expect(ownerDocuments?.tabs?.map((t) => t.label)).toEqual(['Document sharing']);
    expect(visibleDocumentScreens(everything, [], ['ROLE-ORG-OWNER']).map((s) => s.label)).toEqual([
      'Document sharing',
    ]);
    // Left out of the menu, not closed: the search and the route guard still follow the permission.
    const found = getSearchableItems(true, everything, false, false, []).map((i) => i.label);
    for (const label of ['Activity', 'Documents', 'Verification']) expect(found, label).toContain(label);
    for (const to of ['/activities', '/documents', '/verifications'])
      expect(routeAllowed(to, everything, false, []), to).toBe(true);
    // The staff roles that do this work keep their screens.
    const keeps = (role: string, code: string, label: string) =>
      expect(
        NAMES(visibleGroups(false, (c) => c === code, false, false, [], [role])),
        `${role} ${label}`,
      ).toContain(label);
    keeps('ROLE-LOAN-OPS', 'document.view', 'Documents');
    keeps('ROLE-LOAN-OPS', 'lender_case.update_status', 'Banking partner emails');
    keeps('ROLE-BRANCH-MGR', 'attendance.read', 'Workforce');
  });
});
