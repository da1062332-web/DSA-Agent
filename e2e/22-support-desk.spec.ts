// P4-12 internal support desk journey (owner: Dipanshu). The API is mocked at the network layer with an in-memory ticket store that
// follows the real rules (a resolve without a root cause is 422). Synthetic data only.
//   1. An RM opens My support tickets, reports a general problem; it is listed as Open with its SLA badge.
//   2. The DSA owner opens the support desk, starts the ticket, tries to resolve with no root cause (the dialog stops it), then
//      resolves with one; the ticket shows Resolved with the root cause.
// Run locally: start the web app (npm run dev -w @dsa/web), then
//   PLAYWRIGHT_BASE_URL=http://localhost:5173 npx playwright test e2e/22-support-desk.spec.ts
import { expect, test, type Page } from '@playwright/test';
import { PERSONAS, setupPersonaSession } from './helpers/mock-session';

type Ticket = Record<string, unknown> & { id: string; status: string; version: number };

/** An in-memory support API: list, create, get, transitions. */
async function mockSupportApi(page: Page, store: Ticket[], reporterId: string) {
  await page.route(/\/v1\/support-tickets(\?.*)?$/, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = JSON.parse(req.postData() ?? '{}');
      const now = new Date();
      const t: Ticket = {
        id: `stk_e2e_${store.length + 1}`,
        ...body,
        referenceId: body.referenceId ?? null,
        stageAtReport: body.stageAtReport ?? null,
        status: 'OPEN',
        reporterId,
        assigneeId: null,
        rootCause: null,
        dueAt: new Date(now.getTime() + 24 * 3_600_000).toISOString(),
        breachedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        closedAt: null,
        version: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      store.push(t);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(t) });
    }
    const url = new URL(req.url());
    const status = url.searchParams.get('status');
    const data = store.filter((t) => !status || t.status === status);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data, meta: { nextCursor: null, limit: 200 } }),
    });
  });
  await page.route(/\/v1\/support-tickets\/[^/]+\/transitions$/, async (route) => {
    const id = route.request().url().split('/').at(-2)!;
    const body = JSON.parse(route.request().postData() ?? '{}');
    const t = store.find((x) => x.id === id)!;
    if (body.toStatus === 'RESOLVED' && !body.rootCause) {
      return route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Say what caused the problem before resolving it.',
            httpStatus: 422,
            correlationId: 'e2e',
            details: [{ field: 'rootCause', issue: 'REQUIRED' }],
            retryable: false,
          },
        }),
      });
    }
    Object.assign(t, {
      status: body.toStatus,
      version: t.version + 1,
      ...(body.toStatus === 'RESOLVED'
        ? { rootCause: body.rootCause, resolvedAt: new Date().toISOString(), resolvedBy: 'owner' }
        : {}),
    });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(t) });
  });
  await page.route(/\/v1\/support-tickets\/sla-settings$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { etag: '"0"', 'access-control-expose-headers': 'ETag' },
      body: JSON.stringify({ hours: { P1: 4, P2: 24, P3: 72 } }),
    }),
  );
}

test('TEST-SUP-E2E-001 an RM reports a problem and the owner resolves it with a root cause', async ({
  browser,
}) => {
  const store: Ticket[] = [];
  const rm = { ...PERSONAS.rm!, permissions: [...PERSONAS.rm!.permissions, 'support_ticket.create'] };

  // 1. The RM reports a general problem.
  const rmPage = await (await browser.newContext()).newPage();
  await setupPersonaSession(rmPage, rm);
  await mockSupportApi(rmPage, store, rm.userId);
  await rmPage.goto('/support');
  await expect(rmPage.getByTestId('support.mine')).toBeVisible();
  await rmPage.getByTestId('support.report.open').click();
  await rmPage.getByTestId('support.report.submit').click(); // empty: the form says what is missing
  await expect(rmPage.getByTestId('support.report.dialog')).toContainText(
    'Choose what kind of problem it is.',
  );
  await rmPage.getByTestId('support.report.issueType').click({ force: true });
  await rmPage.getByRole('option', { name: 'Something is broken' }).click();
  await rmPage.getByTestId('support.report.title').fill('Dashboard will not load');
  await rmPage.getByTestId('support.report.description').fill('The home page shows a spinner forever.');
  await rmPage.getByTestId('support.report.submit').click();
  await expect(rmPage.getByTestId('support.report.dialog')).toHaveCount(0);
  await expect(rmPage.getByTestId('support.row.stk_e2e_1')).toContainText('Dashboard will not load');
  await expect(rmPage.getByTestId('support.row.stk_e2e_1.sla')).toContainText('Due in');
  expect(store[0]).toMatchObject({
    referenceType: 'GENERAL',
    referenceId: null,
    issueType: 'BUG',
    priority: 'P3',
  });

  // 2. The owner works it.
  const owner = {
    ...PERSONAS.orgOwner!,
    permissions: [...PERSONAS.orgOwner!.permissions, 'support_ticket.create', 'support_ticket.manage'],
  };
  const ownerPage = await (await browser.newContext()).newPage();
  await setupPersonaSession(ownerPage, owner);
  await mockSupportApi(ownerPage, store, rm.userId);
  await ownerPage.goto('/support-desk');
  await expect(ownerPage.getByTestId('support.desk')).toBeVisible();
  await ownerPage.getByTestId('support.row.stk_e2e_1.IN_PROGRESS').click();
  await expect.poll(() => store[0]!.status).toBe('IN_PROGRESS');
  await ownerPage.getByTestId('support.filter.status').click({ force: true });
  await ownerPage.getByRole('option', { name: 'All' }).click();
  await ownerPage.getByTestId('support.row.stk_e2e_1.RESOLVED').click();
  await ownerPage.getByTestId('support.resolve.submit').click(); // no root cause: refused in the dialog
  await expect(ownerPage.getByTestId('support.resolve.dialog')).toContainText('Say what caused the problem');
  await ownerPage.getByTestId('support.resolve.rootCause').fill('Missing empanelment for the lender');
  await ownerPage.getByTestId('support.resolve.submit').click();
  await expect(ownerPage.getByTestId('support.row.stk_e2e_1.rootCause')).toContainText('Missing empanelment');
  expect(store[0]).toMatchObject({ status: 'RESOLVED', rootCause: 'Missing empanelment for the lender' });
});
