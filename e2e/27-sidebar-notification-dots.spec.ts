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
