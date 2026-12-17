import { withSubPermissionBackfill } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import { mfaRequired, type Me } from '../api/useMe';
import { shouldRetry } from './queryClient';
import { hasCloserMenuItem } from './access';
import { visibleGroups } from './Sidebar';

// The menu items and the tabs that open under them (Documents holds Document sharing and Verification).
const labels = (can: (c: string) => boolean, admin = false) =>
  visibleGroups(admin, can).flatMap((g) =>
    g.items.flatMap((i) => [i.label, ...(i.tabs ?? []).map((t) => t.label)]),
  );

const grants = (...codes: string[]): Me['grants'] =>
  codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] }));

describe('sidebar visibility by permission', () => {
  it('hides screens whose API the user cannot call', () => {
    // ROLE-RM on the Beta tenant: no message.send, no complaint.*, no sanction.*.
    const before = ['lead.read', 'task.read', 'application.read', 'verification.read'];
    // Migration M-098 backfills the sub-permissions from the codes a role already holds, so a migrated RM keeps every screen it had.
    const migrated = new Set(withSubPermissionBackfill(before));
    const shown = labels((c) => migrated.has(c));
    expect(shown).toEqual(
      expect.arrayContaining(['Leads', 'Tasks', 'Applications', 'Banking partner cases']),
    );
    // The RM reads verifications on the application page; the verification list is not its screen (task P0-07).
    expect(shown).not.toContain('Verification');
    expect(shown).not.toContain('Messaging');
    expect(shown).not.toContain('Complaints');
    expect(shown).not.toContain('Loan approvals and payouts');
    expect(shown).not.toContain('Rule sets');
    // A role created after the migration with only application.read gets Applications and not Lender cases: reading an application is
    // not working lender cases.
    const created = new Set(before);
    expect(labels((c) => created.has(c))).not.toContain('Banking partner cases');
  });

  it('offers Documents as a real screen to anyone who holds a document permission, not to everyone who can read applications', () => {
    for (const code of ['document.view', 'document.download', 'document.review', 'document.waive']) {
      const item = visibleGroups(false, (c) => c === code)
        .flatMap((g) => g.items)
        .find((i) => i.label === 'Documents');
      expect(item?.to, code).toBe('/documents');
      expect(item?.task).toBeUndefined();
    }
    const readOnly = visibleGroups(false, (c) => c === 'application.read').flatMap((g) =>
      g.items.map((i) => i.label),
    );
    expect(readOnly).toContain('Applications');
    expect(readOnly).not.toContain('Documents');
    // document.upload makes customer upload links: that is Document sharing, not the document workbench. The menu still has the one
    // Documents item, and it opens on the screen the person may use.
    const upload = visibleGroups(false, (c) => c === 'document.upload')
      .flatMap((g) => g.items)
      .find((i) => i.label === 'Documents');
    expect(upload?.to).toBe('/document-sharing');
    expect(upload?.tabs?.map((t) => t.label)).toEqual(['Document sharing']);
  });

  it('shows the Platform Console only in the platform realm, even to a customer-tenant role that holds platform.console', () => {
    const customer = visibleGroups(true, () => true, false).flatMap((g) => g.items.map((i) => i.label));
    expect(customer).not.toContain('Platform Console');
    const platform = visibleGroups(false, () => true, true).flatMap((g) => g.items.map((i) => i.label));
    expect(platform).toContain('Platform Console');
  });

  it('shows a screen when any one of its permissions is held', () => {
    expect(labels((c) => c === 'complaint.create')).toContain('Complaints');
    expect(labels((c) => c === 'config.manage')).toContain('Messaging');
    expect(labels((c) => c === 'rule.simulate')).toContain('Decisions');
  });

  it('keeps only the screens that belong to the person, and drops empty groups', () => {
    const shown = labels(() => false);
    expect(shown).toEqual(expect.arrayContaining(['Home', 'Notifications', 'Security']));
    // Every other screen is tied to the permission its list endpoint enforces, so none of these shows for someone with no grants.
    // Lenders, Products and Workforce used to be open to every staff user; each now has its own read permission.
    for (const hidden of [
      'Banking partners',
      'Products',
      'Workforce',
      'Banking partner cases',
      'Documents',
      'Leads',
      'Customers',
      'Activity',
      'Commission',
      'Payouts',
      'Payment matching',
      'Invoices',
      'Automation rules',
      'Verification workbench',
    ]) {
      expect(shown).not.toContain(hidden);
    }
    const groups = visibleGroups(false, () => false).map((g) => g.title);
    expect(groups).not.toContain('Finance and payments');
    expect(groups).not.toContain('Sales & CRM');
    expect(groups).not.toContain('Analytics & Performance');
  });

  it('shows only the items open to everyone when no check is given (fails closed, not open)', () => {
    // With no permission check, a permission-gated screen must stay hidden; only items without a rule may appear.
    const items = visibleGroups(true).flatMap((g) => g.items);
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThan(30);
    expect(items.map((i) => i.to)).not.toContain('/users');
  });
});

describe('platform realm in the sidebar', () => {
  it('TEST-REALM-WEB-001 a tenant administrator (no platform permission) sees Approvals but not the Platform Console', () => {
    const tenantAdmin = new Set(['config.manage', 'user.manage']);
    const shown = labels((c) => tenantAdmin.has(c), true);
    expect(shown).toContain('Approvals');
    expect(shown).not.toContain('Platform Console');
  });

  it('TEST-REALM-WEB-002 a platform operator sees the Platform Console, and not the tenant administration screens', () => {
    const operator = new Set(['platform.console', 'platform.flags', 'platform.support_access']);
    const shown = labels((c) => operator.has(c), false);
    expect(shown).not.toContain('Approvals');
    expect(
      visibleGroups(false, (c) => operator.has(c)).flatMap((g) => g.items.map((i) => i.label)),
    ).not.toContain('Users');
  });

  it('TEST-REALM-WEB-004 in the platform realm the menu has no tenant screens, whatever the permissions', () => {
    const everything = () => true;
    // Not an admin: a platform operator holds no config.manage or user.manage, and still needs the Platform Console.
    const shown = visibleGroups(false, everything, true).flatMap((g) => g.items.map((i) => i.label));
    expect([...shown].sort()).toEqual(['Home', 'Platform Console', 'Security']);
    for (const tenantScreen of [
      'Leads',
      'Customers',
      'Payouts',
      'Workforce',
      'Invoices',
      'Payment matching',
      'Approvals',
    ])
      expect(shown).not.toContain(tenantScreen);
    // A customer tenant is unaffected, and still has no Platform Console without the permission.
    expect(visibleGroups(true, everything, false).flatMap((g) => g.items).length).toBeGreaterThan(30);
  });

  it('TEST-REALM-WEB-003 the Platform Console item is for the platform realm and needs platform.console there; a customer-tenant role never gets it', () => {
    const inPlatform = (can: (c: string) => boolean) =>
      visibleGroups(false, can, true).flatMap((g) => g.items.map((i) => i.label));
    expect(inPlatform((c) => c === 'platform.console')).toContain('Platform Console');
    expect(inPlatform(() => false)).not.toContain('Platform Console');
    // Customer realm: an admin without the permission, and (since 2026-10-17) a role that holds it by mistake, both get no entry.
    expect(labels((c) => c === 'config.manage' || c === 'user.manage', true)).not.toContain(
      'Platform Console',
    );
    expect(labels((c) => c === 'platform.console', true)).not.toContain('Platform Console');
  });
});

describe('retry policy', () => {
  it('does not retry refused requests', () => {
    expect(shouldRetry(0, new ApiError('FORBIDDEN', 403, 'no'))).toBe(false);
    expect(shouldRetry(0, new ApiError('UNAUTHENTICATED', 401, 'no'))).toBe(false);
  });
  it('retries other failures up to three times', () => {
    expect(shouldRetry(0, new ApiError('DEPENDENCY_UNAVAILABLE', 503, 'down'))).toBe(true);
    expect(shouldRetry(3, new Error('network'))).toBe(false);
  });
});

describe('mfaRequired', () => {
  it('is required for privileged grants only', () => {
    const me = (...c: string[]) => ({ grants: grants(...c) }) as Me;
    expect(mfaRequired(me('config.manage'))).toBe(true);
    expect(mfaRequired(me('lender_case.submit'))).toBe(true);
    expect(mfaRequired(me('lead.read'))).toBe(false);
  });
});

describe('TEST-NAV-ACTIVE one menu item is highlighted', () => {
  const menu = visibleGroups(false, () => true);
  const closer = (to: string, pathname: string) => hasCloserMenuItem(to, pathname, menu);

  it('TEST-NAV-ACTIVE-01 Leads gives way to Calling list and Call queue, and keeps its other pages', () => {
    expect(closer('/leads', '/leads/calling-list')).toBe(true);
    expect(closer('/leads', '/leads/calls')).toBe(true);
    expect(closer('/leads', '/leads')).toBe(false);
    expect(closer('/leads', '/leads/new')).toBe(false);
    expect(closer('/leads', '/leads/lead_1')).toBe(false);
    expect(closer('/leads/calling-list', '/leads/calling-list')).toBe(false);
  });
});
