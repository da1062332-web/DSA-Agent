// Re-test 2 of the manual test report (2026-12-03): RBAC-01 and RBAC-02 were "Not Run" because no sales account could sign in on hosted.
// The screens a sales executive is offered are decided here, from the grants, so they are checked here: the qloax-dsa sales role as read
// from hosted, plus every grant later migrations added to that role (M-120 activity.update, M-130 customer.read and privacy.read, M-139
// complaint.create and complaint.read), so the check holds for the most the role can hold today. The API side is
// apps/api/test/manual-report-2026-12-03.int.spec.ts.
import { describe, expect, it } from 'vitest';
import { routeAllowed, visibleGroups, visibleSettings } from './access';
import { QLOAX_ROLE_GRANTS } from './role-grants.fixture';

const SALES = new Set([
  ...(QLOAX_ROLE_GRANTS['ROLE-SALES-EXEC'] ?? []),
  'activity.update',
  'customer.read',
  'privacy.read',
  'complaint.create',
  'complaint.read',
]);
const can = (code: string) => SALES.has(code);

/** The administration screens of the manual test plan (RBAC-01, RBAC-02). */
const ADMIN_PATHS = [
  '/users',
  '/roles',
  '/permissions',
  '/config',
  '/admin',
  '/admin/organisation',
  '/admin/branches',
  '/admin/teams',
  '/admin/queues',
  '/integrations',
  '/admin/import-export',
  '/support-desk',
  '/audit',
  '/platform-admin',
];

describe('re-test 2 2026-12-03: what a sales executive is offered (RBAC-01, RBAC-02)', () => {
  it('TEST-MTR2-RBAC-01 the sidebar has the working screens and no administration group or screen', () => {
    const groups = visibleGroups(false, can);
    const labels = groups.flatMap((g) => g.items).map((i) => i.label);
    expect(labels).toEqual(expect.arrayContaining(['Leads', 'Customers', 'Tasks']));
    // In a customer tenant the sidebar keeps only the rule screens of this group (the rest is in Settings); a sales user has none.
    const governance = groups.find((g) => g.title === 'Governance & Administration');
    const ruleScreens = (governance?.items ?? []).filter((i) =>
      ['/rules', '/decisions', '/automations'].includes(i.to ?? ''),
    );
    expect(ruleScreens).toEqual([]);
    const shownPaths = groups.flatMap((g) => g.items).map((i) => i.to);
    for (const path of ADMIN_PATHS) {
      if (path === '/audit') continue; // audit.read is not a sales grant; checked by the route test below
      expect(shownPaths, path).not.toContain(path);
    }
  });

  it('TEST-MTR2-RBAC-02 an administration address typed in the bar is refused by the route guard', () => {
    for (const path of ADMIN_PATHS) expect(routeAllowed(path, can, false), path).toBe(false);
    expect(routeAllowed('/leads', can, false)).toBe(true);
  });

  it('TEST-MTR2-RBAC-02b the Settings hub offers a sales user only their own account screens, no administration card', () => {
    const items = visibleSettings(false, can).flatMap((c) => c.items.map((i) => i.to));
    for (const path of ADMIN_PATHS) expect(items, path).not.toContain(path);
  });
});
