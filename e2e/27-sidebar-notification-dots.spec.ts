import { test, expect, type Page } from '@playwright/test';
import { PERSONAS } from './helpers/mock-session';
import { AuthPage } from './pages';

// CMP-NTF.01.1: a dot at the right of a sidebar item while the person has an unread notification about a page in it.
// A telecaller creates a lead and the rules route it to a Relationship Manager: the manager's "Leads" item shows the dot, and
// opening the lead reads the notification and clears the dot.
test.describe('Sidebar notification dots (CMP-NTF.01.1)', () => {
  const notice = (id: string, title: string, deepLink: string) => ({
    id,
    tenantId: 'ten_01JTESTTENANT00000000000000',
    userId: 'usr_rm',
    category: 'LEAD',
    title,
    deepLink,
    readAt: null,
    lockVersion: 0,
    createdAt: '2026-12-17T06:00:00.000Z',
  });

  /** Answers /v1/notifications from a list that POST /read empties, as the API does. Signed in first: the sign-in mocks answer it too. */
  async function serveNotifications(page: Page, unread: ReturnType<typeof notice>[]) {
    const read: string[] = [];
    await page.route('**/v1/notifications**', async (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        const ids: string[] = request.postDataJSON()?.notificationIds ?? [];
        read.push(...ids);
        for (const id of ids) {
          const at = unread.findIndex((n) => n.id === id);
          if (at >= 0) unread.splice(at, 1);
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ newlyMarkedRead: ids.length, readAt: new Date().toISOString() }),
        });
        return;
      }
      if (new URL(request.url()).pathname.endsWith('/stream')) {
        await route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': connected\n\n' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: unread, meta: { unreadCount: unread.length } }),
      });
    });
    return read;
  }

  test('TC-NTF-DOT-01: a lead assigned to the Relationship Manager dots Leads, and opening the lead clears it', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    await authPage.loginAs(PERSONAS.rm, '/tasks');
    const read = await serveNotifications(page, [
      notice('ntf_01JDOT0000000000000000001', 'A new lead has been assigned to you', '/leads/led_dot_1'),
    ]);
    await page.reload();

    const leadsDot = page.getByTestId('shell.nav-dot.leads');
    await expect(leadsDot).toBeVisible();
    await expect(leadsDot).toHaveAccessibleName('New notification');
    await expect(page.getByTestId('shell.nav-dot.customers')).toHaveCount(0);
    await expect(page.getByTestId('shell.nav-dot.tasks')).toHaveCount(0);

    // The dot is inside the Leads item, at its right-hand side.
    const item = page.getByTestId('shell.nav.leads');
    const itemBox = (await item.boundingBox())!;
    const dotBox = (await leadsDot.boundingBox())!;
    expect(dotBox.x).toBeGreaterThan(itemBox.x + itemBox.width / 2);
    await page.screenshot({ path: 'test-results/sidebar-dot-leads.png' });

    // Opening the lead reads the notification, and the dot goes.
    await page.goto('/leads/led_dot_1');
    await expect.poll(() => read).toEqual(['ntf_01JDOT0000000000000000001']);
    await expect(page.getByTestId('shell.nav-dot.leads')).toHaveCount(0);
  });

  test('TC-NTF-DOT-02: opening the Leads list keeps the dot while a lead in it is unseen', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    await authPage.loginAs(PERSONAS.rm, '/tasks');
    const read = await serveNotifications(page, [
      notice('ntf_01JDOT0000000000000000002', 'A new lead has been assigned to you', '/leads/led_dot_2'),
    ]);
    await page.reload();
    await expect(page.getByTestId('shell.nav-dot.leads')).toBeVisible();

    await page.getByTestId('shell.nav.leads').click();
    await expect(page).toHaveURL(/\/leads$/);
    await page.waitForTimeout(800);
    await expect(page.getByTestId('shell.nav-dot.leads')).toBeVisible();
    expect(read).toEqual([]);
  });

  test('TC-NTF-DOT-04: a shut section shows the dot on its heading, and opening it moves the dot to the item', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    await authPage.loginAs(PERSONAS.rm, '/tasks');
    await serveNotifications(page, [
      notice('ntf_01JDOT0000000000000000004', 'A new lead has been assigned to you', '/leads/led_dot_4'),
    ]);
    await page.evaluate(() =>
      localStorage.setItem('qloax_sidebar_sections_v2', JSON.stringify({ 'Sales & CRM': false })),
    );
    await page.reload();

    await expect(page.getByTestId('shell.nav-dot.group.sales-crm')).toBeVisible();
    await expect(page.getByTestId('shell.nav-dot.leads')).not.toBeVisible();

    await page.getByRole('button', { name: /Sales & CRM/ }).click();
    await expect(page.getByTestId('shell.nav-dot.leads')).toBeVisible();
    await expect(page.getByTestId('shell.nav-dot.group.sales-crm')).toHaveCount(0);
  });

  test('TC-NTF-DOT-03: no unread notification, no dot', async ({ page }) => {
    const authPage = new AuthPage(page);
    await authPage.loginAs(PERSONAS.rm, '/tasks');
    await serveNotifications(page, []);
    await page.reload();
    await expect(page.getByTestId('shell.nav.leads')).toBeVisible();
    await expect(page.locator('[data-testid^="shell.nav-dot."]')).toHaveCount(0);
  });
});

// Which lead the dot is about: the lead is marked "New" in the list, and a strip on top names it.
test.describe('Which record the sidebar dot is about (CMP-NTF.01.1)', () => {
  const lead = (id: string, fullName: string) => ({
    id,
    fullName,
    mobileMasked: '+91 ••••• ••101',
    emailMasked: 'a***@example.com',
    productCategory: 'PERSONAL_LOAN',
    state: 'NEW',
    priority: 'MEDIUM',
    branchId: 'MUM01',
    ownerUserId: 'usr_rm',
    duplicateFlag: 'NONE',
    lockVersion: 1,
    createdAt: '2026-12-17T06:00:00.000Z',
  });

  test('TC-NTF-DOT-05: the lead behind the dot is marked "New for you" in the list and named in the strip, and opening it clears both', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    await authPage.loginAs(PERSONAS.rm, '/tasks');
    const unread = [
      {
        id: 'ntf_01JDOT0000000000000000005',
        tenantId: 'ten_01JTESTTENANT00000000000000',
        userId: 'usr_rm',
        category: 'LEAD',
        title: 'A lead has been assigned to you',
        deepLink: '/leads/led_new_for_you',
        readAt: null,
        lockVersion: 0,
        createdAt: '2026-12-17T06:00:00.000Z',
      },
    ];
    await page.route('**/v1/notifications**', async (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        unread.splice(0, unread.length);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ newlyMarkedRead: 1, readAt: new Date().toISOString() }),
        });
        return;
      }
      if (new URL(request.url()).pathname.endsWith('/stream')) {
        await route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': connected\n\n' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: unread, meta: { unreadCount: unread.length } }),
      });
    });
    const mine = lead('led_new_for_you', 'Rahul Mishra');
    const other = lead('led_seen_before', 'Sunita Rao');
    await page.route('**/v1/leads?**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [other, mine], meta: { nextCursor: null, limit: 15 } }),
      }),
    );
    await page.route('**/v1/leads/led_new_for_you', (route) =>
      route.fulfill({
        status: 200,
        headers: { ETag: '"1"' },
        contentType: 'application/json',
        body: JSON.stringify(mine),
      }),
    );
    await page.goto('/leads');

    // The sidebar dot, the strip with the lead's name, and the "New" mark on that lead's row only.
    await expect(page.getByTestId('shell.nav-dot.leads')).toBeVisible();
    const strip = page.getByTestId('leads.new-for-you');
    await expect(strip).toContainText('A lead was assigned to you:');
    await expect(page.getByTestId('leads.new-for-you.led_new_for_you')).toHaveText('Rahul Mishra');
    await expect(page.getByTestId('leads.new.led_new_for_you')).toBeVisible();
    await expect(page.getByTestId('leads.new.led_seen_before')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/leads-new-for-you.png' });

    // Opening the lead from the strip reads the notification: the strip, the mark and the dot are gone.
    await page.getByTestId('leads.new-for-you.led_new_for_you').click();
    await expect(page).toHaveURL(/\/leads\/led_new_for_you$/);
    await expect(page.getByTestId('shell.nav-dot.leads')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId('leads.new-for-you')).toHaveCount(0);
    await expect(page.getByTestId('leads.new.led_new_for_you')).toHaveCount(0);
  });
});
