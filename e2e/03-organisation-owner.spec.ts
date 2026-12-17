import { test, expect } from '@playwright/test';
import { PERSONAS } from './helpers/mock-session';
import { AuthPage, OrgOwnerPage } from './pages';

test.describe('Persona 03: Organisation Owner (ROLE-ORG-OWNER)', () => {
  // =========================================================================
  // TC-OWN-01: Executive Portfolio Overview & Platform Financial Visibility
  // =========================================================================
  test('TC-OWN-01: Executive Portfolio Overview & Platform Financial Visibility', async ({ page }) => {
    const authPage = new AuthPage(page);
    const orgOwnerPage = new OrgOwnerPage(page);

    // 1. Role Login via Page Object
    await authPage.loginAs(PERSONAS.orgOwner, '/');

    // 2. Verify Executive Overview
    await orgOwnerPage.showBanner(
      'Executive Overview',
      'Reviewing high-level DSA portfolio and financial operations',
    );
    await expect(orgOwnerPage.leadsCrmHeading).toBeVisible();
    await expect(orgOwnerPage.loanAppsHeading).toBeVisible();
    await orgOwnerPage.pause(1500);

    // 3. Role Logout via Page Object
    await authPage.logout();
  });

  // =========================================================================
  // TC-OWN-02: Channel Partner & Connector Management (MOD-CON)
  // =========================================================================
  test('TC-OWN-02: Channel Partner & Connector Management', async ({ page }) => {
    const authPage = new AuthPage(page);
    const orgOwnerPage = new OrgOwnerPage(page);

    // 1. Role Login via Page Object. Signed in first: the shared sign-in mocks answer /v1/connectors too, and the
    // route added last wins.
    await authPage.loginAs(PERSONAS.orgOwner, '/connectors');
    await page.route('**/v1/connectors**', async (route) => {
      // Not the dashboard figures: a list shape there breaks the page.
      if (new URL(route.request().url()).pathname.endsWith('/summary')) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: 'con_apex_001',
              code: 'APEX-FIN',
              legalName: 'Apex Advisory Partners',
              contactPerson: 'Apex Partner',
              connectorType: 'INDIVIDUAL',
              status: 'ACTIVE',
              mobileE164: '+91 98765 43210',
              email: 'partner@apexfin.com',
              panMasked: 'ABCDE••••F',
              gstin: null,
              createdAt: '2026-01-01T00:00:00.000Z',
            },
            {
              id: 'con_bluestar_002',
              code: 'BLUE-STAR',
              legalName: 'BlueStar Wealth Management',
              contactPerson: 'BlueStar Contact',
              connectorType: 'INSTITUTIONAL',
              status: 'ACTIVE',
              mobileE164: '+91 98111 22334',
              email: 'contact@bluestar.com',
              panMasked: 'XYZPQ••••R',
              gstin: '27XYZPQ1234R1Z5',
              createdAt: '2026-01-02T00:00:00.000Z',
            },
          ],
        }),
      });
    });

    await page.route('**/v1/attribution-change-requests**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    });

    await page.route('**/v1/attribution-disputes**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    });

    await page.reload();

    // 2. Verify Connectors Directory
    await orgOwnerPage.showBanner(
      'Connector Directory',
      'Inspecting channel partners, commission tiers and bank accounts',
    );
    await expect(page.getByText('Apex Advisory Partners')).toBeVisible();
    await expect(page.getByText('BlueStar Wealth Management')).toBeVisible();
    await expect(page.getByText('INDIVIDUAL')).toBeVisible();
    await expect(page.getByText('INSTITUTIONAL')).toBeVisible();
    await orgOwnerPage.pause(1500);

    // 3. Role Logout via Page Object
    await authPage.logout();
  });

  test('TC-OWN-02B: the person who added a payout bank account is not offered Approve', async ({ page }) => {
    const authPage = new AuthPage(page);
    const account = (id: string, createdBy: string, holder: string) => ({
      id,
      connectorId: 'con_apex_001',
      accountHolderName: holder,
      accountMasked: 'XXXX4321',
      ifscCode: 'HDFC0000001',
      status: 'PENDING_APPROVAL',
      createdBy,
      createdAt: '2026-12-16T00:00:00.000Z',
      lockVersion: 0,
    });
    // Signed in first: the shared sign-in mocks answer /v1/connectors too, and the route added last wins.
    // The mocked owner holds only the read and manage codes; the real role can also approve.
    const owner = PERSONAS.orgOwner!;
    await authPage.loginAs(
      { ...owner, permissions: [...owner.permissions, 'connector.bank_change_approve'] },
      '/connectors',
    );
    await page.route('**/v1/connectors**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      // The page's other connector reads (the dashboard figures, the workspace tabs) are not what this test is about.
      if (!path.endsWith('/bank-accounts') && !path.endsWith('/connectors')) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      const items = path.endsWith('/bank-accounts')
        ? [
            account('cba_own', 'usr_owner_01', 'Added By Me'),
            account('cba_other', 'usr_fin_01', 'Added By Finance'),
          ]
        : path.endsWith('/connectors')
          ? [
              {
                id: 'con_apex_001',
                legalName: 'Apex Advisory Partners',
                contactPerson: 'Apex Partner',
                connectorType: 'INDIVIDUAL',
                status: 'ACTIVE',
                mobileE164: '+919800000001',
                email: 'partner@example.com',
                panMasked: 'XXXXX1234X',
                gstin: null,
                lockVersion: 1,
                createdAt: '2026-01-01T00:00:00.000Z',
              },
            ]
          : [];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items, data: items }),
      });
    });

    await page.reload();
    await page.getByTestId('con.view.con_apex_001').click();
    await page.getByRole('tab', { name: /bank/i }).click();

    const own = page.getByRole('row', { name: /Added By Me/ });
    await expect(own.getByRole('button', { name: 'Someone else must approve' })).toBeDisabled();
    const other = page.getByRole('row', { name: /Added By Finance/ });
    await expect(other.getByRole('button', { name: 'Approve (SOD)' })).toBeEnabled();
    await authPage.logout();
  });

  test('TC-OWN-02C: the owner enters the four partner tax settings on Configuration and each is saved on its own', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const owner = PERSONAS.orgOwner!;
    // The mocked owner holds neither settings code; the real role holds both.
    await authPage.loginAs(
      { ...owner, permissions: [...owner.permissions, 'settings.manage', 'config.manage'] },
      '/config',
    );

    const KEYS = [
      'finance.tdsRateBps',
      'finance.tdsThresholdRupees',
      'finance.tdsNoPanRateBps',
      'finance.partnerGstRateBps',
    ];
    const stored = new Map<string, number>();
    const puts: { key: string; ifMatch: string | undefined; body: unknown }[] = [];
    let failOn: string | null = null;

    await page.route('**/v1/config', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { ETag: '"1"' },
        body: JSON.stringify({
          tenant: {
            id: 'ten_e2e',
            slug: 'qloax-dsa',
            legalName: 'Qloax Finserv Private Limited',
            tenantType: 'DSA',
            dataRegion: 'ap-south-1',
            timezone: 'Asia/Kolkata',
            status: 'ACTIVE',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          organisation: {
            id: 'org_e2e',
            name: 'Qloax Finserv',
            constitution: 'PRIVATE_LIMITED',
            lockVersion: 1,
          },
          operationalSettings: {},
        }),
      });
    });
    await page.route('**/v1/branches**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });
    await page.route('**/v1/settings/effective', async (route) => {
      const data = KEYS.map((key) => ({
        key,
        value: stored.get(key) ?? null,
        origin: { scopeType: stored.has(key) ? 'TENANT' : 'PLATFORM', scopeId: null },
        locked: false,
        description: key,
        tenantVersion: stored.has(key) ? 1 : 0,
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data, meta: { nextCursor: null, limit: data.length } }),
      });
    });
    await page.route('**/v1/settings/TENANT/**', async (route) => {
      const key = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!);
      const body = route.request().postDataJSON() as { value: number };
      puts.push({ key, ifMatch: route.request().headers()['if-match'], body });
      if (key === failOn) {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid value for ' + key + '.',
              httpStatus: 422,
              correlationId: 'corr_e2e',
              details: [],
              retryable: false,
            },
          }),
        });
        return;
      }
      stored.set(key, body.value);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ key }) });
    });

    await page.reload();
    await page.getByTestId('config.tab.partner-tax').click();
    await expect(page.getByTestId('config.partner-tax.blocked')).toBeVisible();
    await expect(page.getByTestId('config.partner-tax.status')).toHaveText('Not set');
    const save = page.getByTestId('config.partner-tax.save');
    await expect(save).toBeDisabled();

    // A value that is not a number is refused on the screen, and Save stays off.
    await page.getByLabel('TDS rate (%)').fill('two');
    await page.getByLabel('Yearly TDS threshold (₹)').fill('20000');
    await page.getByLabel('TDS rate with no PAN (%)').fill('20');
    await page.getByLabel('Partner GST rate (%)').fill('18');
    await expect(page.getByText('Enter a percentage from 0 to 100')).toBeVisible();
    await expect(save).toBeDisabled();

    // The second value is refused by the server: the first is saved, the rest are not tried, and the screen says so.
    await page.getByLabel('TDS rate (%)').fill('2');
    failOn = 'finance.tdsThresholdRupees';
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByTestId('config.partner-tax.error')).toContainText('1 of 4 values were saved');
    expect(puts.map((p) => p.key)).toEqual(['finance.tdsRateBps', 'finance.tdsThresholdRupees']);

    // Saving again writes only what is not saved yet, against the version the server now reports.
    failOn = null;
    puts.length = 0;
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByTestId('config.partner-tax.status')).toHaveText('Saved');
    await expect(page.getByTestId('config.partner-tax.blocked')).toHaveCount(0);
    expect(puts).toEqual([
      { key: 'finance.tdsThresholdRupees', ifMatch: '"0"', body: { value: 20000, locked: false } },
      { key: 'finance.tdsNoPanRateBps', ifMatch: '"0"', body: { value: 2000, locked: false } },
      { key: 'finance.partnerGstRateBps', ifMatch: '"0"', body: { value: 1800, locked: false } },
    ]);
    expect(Object.fromEntries(stored)).toEqual({
      'finance.tdsRateBps': 200,
      'finance.tdsThresholdRupees': 20000,
      'finance.tdsNoPanRateBps': 2000,
      'finance.partnerGstRateBps': 1800,
    });
    await expect(page.getByTestId('config.partner-tax.tdsRateBps')).toHaveValue('2');
    await authPage.logout();
  });

  // =========================================================================
  // TC-OWN-03: Segregation of Duties Enforcement (SOD-03 / Dual-Control)
  // =========================================================================
  test('TC-OWN-03: Segregation of Duties Enforcement (SOD-03 / Dual-Control)', async ({ page }) => {
    const authPage = new AuthPage(page);
    const orgOwnerPage = new OrgOwnerPage(page);

    // 1. Role Login via Page Object
    await authPage.loginAs(PERSONAS.orgOwner, '/');

    // 2. QA plan Module 10C step 3: the Owner sees financial views, but payout.approve belongs to ROLE-COMMISSION-APPROVER
    // only (Notion Roles §7, SOD-03), so the approval queue offers no approve action
    await orgOwnerPage.showBanner(
      'Dual-Control Enforcement',
      'Verifying maker-checker segregation on financial authorizations',
    );
    await page.route('**/v1/payout-requests**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'pay_req_qa_owner_001',
              connectorId: 'con_qa_001',
              origin: 'MANUAL',
              total: '5000',
              status: 'SUBMITTED',
              submittedBy: 'usr_finance_01',
              submittedAt: new Date().toISOString(),
              paymentRefMasked: null,
              lines: [{ id: 'pline_qa_owner_001', payableId: 'pyb_qa_001', amount: '5000', currency: 'INR' }],
            },
          ],
          meta: { nextCursor: null, limit: 50 },
        }),
      });
    });
    await orgOwnerPage.goto('/payouts');
    // The payout id is not shown on the page any more; the queue's count says the request arrived.
    await expect(page.getByRole('tab', { name: /Approval Queue \(1\)/ })).toBeVisible();
    await page.getByRole('tab', { name: /Approval Queue/i }).click();
    await expect(page.getByRole('button', { name: /Review & Decide \(SOD-03\)/i })).toBeDisabled();
    await orgOwnerPage.pause(1200);

    // 3. QA plan Module 10C step 5: rule editing and the platform console are outside the Owner's permission set
    await orgOwnerPage.showBanner('Permission Boundary', 'Rule governance and platform console are refused');
    await orgOwnerPage.expectForbidden('/rules');
    await orgOwnerPage.expectForbidden('/platform-admin');
    await orgOwnerPage.pause(1200);

    // 3. Role Logout via Page Object
    await authPage.logout();
  });
});
