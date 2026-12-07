// P3-02 mobile PWA: offline lead capture syncs exactly once (owner: Dipanshu). Phone-sized browser, RM signed in (mock session), the
// API mocked at the network layer and idempotent like the real one: a repeated Idempotency-Key replays the first answer.
//   1. Field mode opens; the network goes off ("airplane mode").
//   2. The RM saves lead "Sunita Synthetic"; the bar says 1 waiting and nothing is sent.
//   3. Signal returns; the first POST reaches the server but the answer is lost on the way back.
//   4. The retry sends the same Idempotency-Key, so the server creates nothing new; the bar clears.
//   5. A reload sends nothing more: the queue is empty.
// Run locally: start the web app (npm run dev -w @dsa/web), then
//   PLAYWRIGHT_BASE_URL=http://localhost:5173 npx playwright test e2e/21-pwa-offline-field.spec.ts
// Synthetic data only.
import { expect, test, type Page } from '@playwright/test';
import { PERSONAS, setupPersonaSession } from './helpers/mock-session';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

// The app tells whether the CRM can be reached by asking the API's /health and sign-in's /auth/v1/health (pwa/connectivity.ts). The API
// is mocked here, so these answer too. serversDown: neither answers (no usable connection although the browser says online);
// apiDown: only the CRM API is down, the internet (sign-in) works.
let serversDown = false;
let apiDown = false;
test.beforeEach(async ({ page }, testInfo) => {
  serversDown = false;
  apiDown = false;
  if (testInfo.title.startsWith('TEST-PWA-E2E-006')) return; // talks to the real servers
  await page.route(/\/(auth\/v1\/)?health(\?.*)?$/, (route) =>
    serversDown || (apiDown && !route.request().url().includes('/auth/v1/'))
      ? route.abort('internetdisconnected')
      : route.fulfill({
          status: 200,
          contentType: 'application/json',
          // The checks are CORS requests (sign-in sends an apikey header, so Chrome asks first with OPTIONS).
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': '*',
            'access-control-allow-methods': 'GET, OPTIONS',
          },
          body: '{"status":"ok"}',
        }),
  );
});

test('TEST-PWA-E2E-001 a lead saved offline is created exactly once when the signal returns, even after a lost response', async ({
  page,
  context,
}) => {
  const rm = { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' };
  await setupPersonaSession(page, rm);

  const created = new Map<string, { id: string }>();
  const keys: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  let loseFirstAnswer = true;
  await page.route('**/v1/leads', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const key = route.request().headers()['idempotency-key'] ?? '';
    keys.push(key);
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    if (!created.has(key))
      created.set(key, { id: `lead_01JPWAE2E${String(created.size + 1).padStart(6, '0')}` });
    if (loseFirstAnswer) {
      loseFirstAnswer = false;
      return route.abort('connectionreset'); // processed by the server, but the phone never hears back
    }
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        ...created.get(key),
        fullName: 'Sunita Synthetic',
        state: 'NEW',
        lockVersion: 0,
      }),
    });
  });
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: rm.userId,
        tenantId: rm.tenantId ?? 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
        email: rm.email,
        displayName: rm.displayName,
        primaryBranchId: rm.primaryBranchId,
        queueIds: [],
        grants: rm.permissions.map((code) => ({ code, scope: 'BRANCH', branchIds: [rm.primaryBranchId] })),
        mfaVerifiedAt: new Date().toISOString(),
      }),
    }),
  );
  await page.route('**/v1/me/push-config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, vapidPublicKey: null }),
    }),
  );

  await page.goto('/field');
  await expect(page.getByTestId('field')).toBeVisible();

  // 1–2. Airplane mode: the lead is kept on the phone.
  await context.setOffline(true);
  await expect(page.getByTestId('field.network')).toHaveText('Offline');
  await page.getByTestId('field.lead.fullName').fill('Sunita Synthetic');
  await page.getByTestId('field.lead.mobile').fill('9800000001');
  await page.getByTestId('field.lead.consent').check();
  await page.getByTestId('field.lead.save').click();
  await expect(page.getByTestId('field.lead.saved')).toContainText('Saved on this phone');
  await expect(page.getByTestId('pwa.syncBar')).toContainText('Offline · 1 waiting');
  expect(keys).toEqual([]);

  // 3. Signal returns: the first attempt is processed but its answer is lost, so the item still waits.
  await context.setOffline(false);
  await expect.poll(() => keys.length).toBe(1);
  await expect(page.getByTestId('pwa.syncBar')).toContainText('1 waiting');

  // 4. Retry with the same key: no second lead.
  await page.getByTestId('pwa.syncBar.sync').click();
  await expect.poll(() => keys.length).toBe(2);
  await expect(page.getByTestId('pwa.syncBar')).toHaveCount(0);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(created.size).toBe(1);
  expect(bodies[0]).toMatchObject({
    fullName: 'Sunita Synthetic',
    branchId: 'br_pune_01',
    consent: { purpose: 'CONTACT', channel: 'IN_PERSON' },
  });
  expect(bodies[1]).toEqual(bodies[0]);

  // 5. Nothing is left to send.
  await page.reload();
  await expect(page.getByTestId('field')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(keys.length).toBe(2);
});

test('TEST-PWA-E2E-003 a CRM page in use switches to field mode by itself when the signal goes, and leads back when it returns', async ({
  page,
  context,
}) => {
  const rm = { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' };
  await setupPersonaSession(page, rm);
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: rm.userId,
        tenantId: rm.tenantId ?? 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
        email: rm.email,
        displayName: rm.displayName,
        primaryBranchId: rm.primaryBranchId,
        queueIds: [],
        grants: rm.permissions.map((code) => ({ code, scope: 'BRANCH', branchIds: [rm.primaryBranchId] })),
        mfaVerifiedAt: new Date().toISOString(),
      }),
    }),
  );
  await page.route('**/v1/me/push-config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, vapidPublicKey: null }),
    }),
  );

  await page.goto('/account/security');
  await expect(page).toHaveURL(/\/account\/security$/);

  // Signal gone: after the grace period (3 s) the shell switches to field mode on its own.
  await context.setOffline(true);
  await expect(page).toHaveURL(/\/field$/, { timeout: 10_000 });
  await expect(page.getByTestId('field.switched')).toBeVisible();

  // Signal back: field mode offers the page the user was on.
  await context.setOffline(false);
  await expect(page.getByTestId('field.signalBack')).toBeVisible();
  await page.getByTestId('field.back').click();
  await expect(page).toHaveURL(/\/account\/security$/);
});

test('TEST-PWA-E2E-004 a lead half-typed on /leads/new carries over to field mode when the signal goes, and back again', async ({
  page,
  context,
}) => {
  const rm = { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' };
  await setupPersonaSession(page, rm);
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: rm.userId,
        tenantId: rm.tenantId ?? 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
        email: rm.email,
        displayName: rm.displayName,
        primaryBranchId: rm.primaryBranchId,
        queueIds: [],
        grants: rm.permissions.map((code) => ({ code, scope: 'BRANCH', branchIds: [rm.primaryBranchId] })),
        mfaVerifiedAt: new Date().toISOString(),
      }),
    }),
  );
  await page.route('**/v1/me/push-config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, vapidPublicKey: null }),
    }),
  );

  await page.goto('/leads/new');
  await page.getByTestId('lead-form.fullName').fill('Kavya Synthetic');
  await page.getByTestId('lead-form.mobile').fill('9800000002');

  // Signal gone: field mode opens with what was typed; consent is asked again.
  await context.setOffline(true);
  await expect(page).toHaveURL(/\/field$/, { timeout: 10_000 });
  await expect(page.getByTestId('field.lead.carried')).toBeVisible();
  await expect(page.getByTestId('field.lead.fullName')).toHaveValue('Kavya Synthetic');
  await expect(page.getByTestId('field.lead.mobile')).toHaveValue('9800000002');
  await expect(page.getByTestId('field.lead.consent')).not.toBeChecked();
  await page.getByTestId('field.lead.email').fill('kavya@example.com');

  // Signal back without saving here: /leads/new gets the lead back, with the edit made in field mode.
  await context.setOffline(false);
  await page.getByTestId('field.back').click();
  await expect(page).toHaveURL(/\/leads\/new$/);
  await expect(page.getByTestId('lead-form.fullName')).toHaveValue('Kavya Synthetic');
  await expect(page.getByTestId('lead-form.email')).toHaveValue('kavya@example.com');
});

test('TEST-PWA-E2E-005 the browser still says online but the CRM cannot be reached (Wi-Fi off beside a virtual adapter): it switches all the same', async ({
  page,
}) => {
  const rm = { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' };
  await setupPersonaSession(page, rm);
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: rm.userId,
        tenantId: rm.tenantId ?? 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
        email: rm.email,
        displayName: rm.displayName,
        primaryBranchId: rm.primaryBranchId,
        queueIds: [],
        grants: rm.permissions.map((code) => ({ code, scope: 'BRANCH', branchIds: [rm.primaryBranchId] })),
        mfaVerifiedAt: new Date().toISOString(),
      }),
    }),
  );
  await page.route('**/v1/me/push-config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, vapidPublicKey: null }),
    }),
  );

  await page.goto('/account/security');
  await expect(page).toHaveURL(/\/account\/security$/);

  // No 'offline' event and navigator.onLine stays true; only the servers stop answering.
  serversDown = true;
  await expect(page).toHaveURL(/\/field$/, { timeout: 25_000 });
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.getByTestId('field.network')).toHaveText('Offline');

  serversDown = false;
  await expect(page.getByTestId('field.signalBack')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('field.network')).toHaveText('Online');
});

async function signInRm(page: Page) {
  const rm = { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' };
  await setupPersonaSession(page, rm);
  await page.route('**/v1/me/push-config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, vapidPublicKey: null }),
    }),
  );
}

test('TEST-PWA-E2E-007 only the CRM server is down (the internet works): no switch to field mode; field mode says the server is unreachable', async ({
  page,
}) => {
  await signInRm(page);
  await page.goto('/account/security');
  await expect(page).toHaveURL(/\/account\/security$/);
  apiDown = true;
  // Two full check rounds: still in the CRM.
  await page.waitForTimeout(16_000);
  await expect(page).toHaveURL(/\/account\/security$/);

  await page.goto('/field');
  await expect(page.getByTestId('field.network')).toHaveText('CRM unreachable', { timeout: 15_000 });
  await expect(page.getByTestId('field.serverDown')).toBeVisible();
  // Open CRM is not blocked: the CRM opens (and shows its own error while the server is down).
  await page.getByTestId('field.openCrm').click();
  await expect(page).not.toHaveURL(/\/field$/);
});

test('TEST-PWA-E2E-008 Open CRM with no signal explains why and opens the CRM by itself once the signal is back', async ({
  page,
  context,
}) => {
  await signInRm(page);
  await page.goto('/account/security');
  await context.setOffline(true);
  await expect(page).toHaveURL(/\/field$/, { timeout: 10_000 });

  await page.getByTestId('field.openCrm').click();
  await expect(page).toHaveURL(/\/field$/);
  await expect(page.getByTestId('field.crmWaiting')).toBeVisible();

  await context.setOffline(false);
  await expect(page).toHaveURL(/\/account\/security$/, { timeout: 15_000 });
});

test('TEST-PWA-E2E-009 the offline lead form has every /leads/new field: a branch kept from the last connection, source, priority and consent go out as chosen', async ({
  page,
  context,
}) => {
  await signInRm(page);
  const bodies: Record<string, unknown>[] = [];
  await page.route('**/v1/leads', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'lead_01JPWAE2E000009',
        fullName: 'Asha Synthetic',
        state: 'NEW',
        lockVersion: 0,
      }),
    });
  });

  // Online once: field mode keeps the branch list (the helper serves MUM01 and PUN01).
  await page.goto('/field');
  await expect(page.getByTestId('field.network')).toHaveText('Online');
  await expect(page.getByTestId('field.lead.branch')).toBeAttached();

  // Signal gone: every field is still there and the kept branches can be chosen.
  await context.setOffline(true);
  await expect(page.getByTestId('field.network')).toHaveText('Offline', { timeout: 10_000 });
  await page.getByTestId('field.lead.fullName').fill('Asha Synthetic');
  await page.getByTestId('field.lead.mobile').fill('9800000009');
  const pick = async (testId: string, option: string | RegExp) => {
    await page.getByTestId(testId).locator('xpath=..').getByRole('combobox').click();
    await page.getByRole('option', { name: option }).click();
  };
  await pick('field.lead.branch', /PUN01/);
  await pick('field.lead.source', 'Campaign');
  await pick('field.lead.priority', 'High');
  await page.getByTestId('field.lead.campaign').fill('Diwali drive');
  await pick('field.lead.consentChannel', 'Phone');
  await page.getByTestId('field.lead.consent').check();
  await page.getByTestId('field.lead.save').click();
  await expect(page.getByTestId('field.lead.saved')).toContainText('Saved on this phone');
  expect(bodies).toEqual([]);

  // Signal back: the lead goes out with what was chosen.
  await context.setOffline(false);
  await expect.poll(() => bodies.length, { timeout: 15_000 }).toBe(1);
  expect(bodies[0]).toMatchObject({
    fullName: 'Asha Synthetic',
    branchId: 'PUN01',
    source: 'CAMPAIGN',
    subSource: 'FIELD_APP',
    campaign: 'Diwali drive',
    priority: 'HIGH',
    consent: { purpose: 'CONTACT', noticeVersion: 'v1.0', channel: 'PHONE' },
  });
});

// Against the real API and sign-in, no mocked health answers: run with the API up (npm run dev) and
//   PWA_REAL_SERVERS=1 PLAYWRIGHT_BASE_URL=http://localhost:5173 npx playwright test e2e/21-pwa-offline-field.spec.ts -g E2E-006
test('TEST-PWA-E2E-006 with the real servers up, the app stays online (their security headers do not fail the check)', async ({
  page,
  context,
}) => {
  test.skip(!process.env.PWA_REAL_SERVERS, 'set PWA_REAL_SERVERS=1 with the API running');
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && /health/.test(m.text()) && errors.push(m.text()));
  page.on(
    'requestfailed',
    (r) => /health/.test(r.url()) && errors.push(`${r.url()} ${r.failure()?.errorText}`),
  );
  await setupPersonaSession(page, { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' });
  // The sign-in is the test's own, so the real API would refuse it (401 signs out): only the health checks go to the real servers.
  await page.route('**/v1/me/push-config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, vapidPublicKey: null }),
    }),
  );
  await page.goto('/field');
  await expect(page.getByTestId('field.network')).toHaveText('Online');
  // Two full check rounds (every 10 s, a failure confirmed 3 s later) and still online.
  await page.waitForTimeout(25_000);
  await expect(page.getByTestId('field.network')).toHaveText('Online');
  expect(errors).toEqual([]);
  // A real loss of signal is still seen.
  await context.setOffline(true);
  await expect(page.getByTestId('field.network')).toHaveText('Offline', { timeout: 10_000 });
  await context.setOffline(false);
  await expect(page.getByTestId('field.network')).toHaveText('Online', { timeout: 15_000 });
});

// Needs the production build, where the service worker exists: npm run build -w @dsa/web, then
//   npx vite preview --port 4173 (in apps/web) and PWA_PREVIEW_URL=http://localhost:4173 npx playwright test e2e/21-pwa-offline-field.spec.ts
const PREVIEW = process.env.PWA_PREVIEW_URL;

test('TEST-PWA-E2E-002 the production build is installable (Chrome reports no installability error) and opens with no signal', async ({
  page,
  context,
}) => {
  test.skip(!PREVIEW, 'set PWA_PREVIEW_URL to a `vite preview` of the production build');
  await setupPersonaSession(page, { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' });
  await page.goto(`${PREVIEW}/field`);
  await expect(page.getByTestId('field')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload(); // now controlled by the worker
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // The same verdict Lighthouse's installable check reads.
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as {
    installabilityErrors: { errorId: string }[];
  };
  // Playwright contexts are incognito, where Chrome never offers to install; every other check (manifest, icons, worker) must pass.
  expect(installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([]);
  const manifest = (await cdp.send('Page.getAppManifest')) as { errors: unknown[]; url: string };
  expect(manifest.errors).toEqual([]);
  expect(manifest.url).toContain('/manifest.webmanifest');

  // Cold start with no signal: the shell comes from the worker's cache, and field mode works.
  await context.setOffline(true);
  await page.goto(`${PREVIEW}/field?cold=1`);
  await expect(page.getByTestId('field')).toBeVisible();
  // Proof there is no network: an unmocked request fails. (The /v1 mocks above answer even offline, and Playwright's emulated offline
  // does not update navigator.onLine for a page loaded after it, so neither can serve as the proof.)
  const probe = () =>
    fetch('https://fonts.googleapis.com/css2?family=Inter', { mode: 'no-cors' }).then(
      () => 'reached',
      () => 'failed',
    );
  expect(await page.evaluate(probe)).toBe('failed');

  // No API response was ever stored in Cache Storage.
  const cachedApi = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys())
      for (const r of await (await caches.open(name)).keys()) urls.push(r.url);
    return urls.filter((u) => /\/(v1|auth|public|portal)\//.test(new URL(u).pathname));
  });
  expect(cachedApi).toEqual([]);
});

/** The RM in field mode, with an API that records every create and can refuse leads. */
async function fieldWithRecordingApi(page: Page, refuse: () => boolean = () => false) {
  await setupPersonaSession(page, { ...PERSONAS.rm!, primaryBranchId: 'br_pune_01' });
  const posts: { path: string; key: string; body: Record<string, unknown> }[] = [];
  await page.route(/\/v1\/(leads|activities)$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const path = new URL(route.request().url()).pathname;
    posts.push({
      path,
      key: route.request().headers()['idempotency-key'] ?? '',
      body: JSON.parse(route.request().postData() ?? '{}'),
    });
    if (path.endsWith('/leads') && refuse()) {
      return route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'The mobile number is not accepted.',
            httpStatus: 422,
            correlationId: 'cor_e2e',
            details: [],
            retryable: false,
          },
        }),
      });
    }
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ id: path.endsWith('/leads') ? 'lead_01JPWAE2E000010' : 'act_01JPWAE2E000010' }),
    });
  });
  await page.route('**/v1/me/push-config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, vapidPublicKey: null }),
    }),
  );
  await page.goto('/field');
  await expect(page.getByTestId('field')).toBeVisible();
  return posts;
}

async function fillLead(page: Page, name: string, mobile: string) {
  await page.getByTestId('field.lead.fullName').fill(name);
  await page.getByTestId('field.lead.mobile').fill(mobile);
  await page.getByTestId('field.lead.consent').check();
}

test('TEST-PWA-E2E-010 a double tap on Save sends one lead', async ({ page }) => {
  const posts = await fieldWithRecordingApi(page);
  await expect(page.getByTestId('field.network')).toHaveText('Online');
  await fillLead(page, 'Double Tap Synthetic', '9800000003');
  await page.getByTestId('field.lead.save').dblclick();
  await expect.poll(() => posts.length).toBe(1);
  await page.waitForTimeout(2000);
  expect(posts.length).toBe(1);
  await expect(page.getByTestId('field.lead.saved')).toBeVisible();
});

test('TEST-PWA-E2E-011 a lead waiting on the phone is corrected before it is sent, and its activity follows it', async ({
  page,
  context,
}) => {
  const posts = await fieldWithRecordingApi(page);
  await context.setOffline(true);
  await expect(page.getByTestId('field.network')).toHaveText('Offline');
  await fillLead(page, 'Waiting Synthetic', '9800000004');
  await page.getByTestId('field.lead.save').click();
  await expect(page.getByTestId('field.lead.saved')).toBeVisible();

  // The activity tab offers the saved lead straight away.
  await page.getByTestId('field.tab.activity').click();
  await page.getByRole('combobox', { name: /About/ }).click();
  await page.getByRole('option', { name: /Waiting Synthetic/ }).click();
  await page.getByTestId('field.activity.save').click();
  await expect(page.getByTestId('pwa.syncBar')).toContainText('2 waiting');

  // Something half-typed for the next lead is still there after the correction.
  await page.getByTestId('field.tab.lead').click();
  await page.getByTestId('field.lead.fullName').fill('Next Synthetic');
  await page.getByTestId('pwa.syncBar.view').click();
  await page.getByTestId(/^pwa\.item\.edit\./).click();
  await expect(page.getByTestId('field.lead.editing')).toContainText('Waiting Synthetic');
  await expect(page.getByTestId('field.lead.mobile')).toHaveValue('9800000004');
  await page.getByTestId('field.lead.mobile').fill('9800000005');
  await page.getByTestId('field.lead.save').click();
  await expect(page.getByTestId('field.edit.saved')).toBeVisible();
  await expect(page.getByTestId('field.lead.fullName')).toHaveValue('Next Synthetic');
  expect(posts).toEqual([]);

  await context.setOffline(false);
  await expect.poll(() => posts.length, { timeout: 40_000 }).toBe(2);
  expect(posts[0]!.body).toMatchObject({ fullName: 'Waiting Synthetic', mobile: '9800000005' });
  expect(posts[1]!.body).toMatchObject({ subjectType: 'LEAD', subjectId: 'lead_01JPWAE2E000010' });
  await expect(page.getByTestId('pwa.syncBar')).toHaveCount(0);
});

test('TEST-PWA-E2E-012 a refused lead is corrected and sent with a new key; deleting one asks first', async ({
  page,
  context,
}) => {
  let refuse = true;
  const posts = await fieldWithRecordingApi(page, () => refuse);
  await fillLead(page, 'Refused Synthetic', '9800000006');
  await page.getByTestId('field.lead.save').click();
  await expect(page.getByTestId('pwa.syncBar')).toContainText('1 could not be saved');

  await page.getByTestId('pwa.syncBar.view').click();
  await page.getByTestId(/^pwa\.item\.edit\./).click();
  await expect(page.getByTestId('field.lead.editing')).toContainText('The mobile number is not accepted.');
  refuse = false;
  await page.getByTestId('field.lead.mobile').fill('9800000007');
  await page.getByTestId('field.lead.save').click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]!.body).toMatchObject({ mobile: '9800000007' });
  expect(posts[1]!.key).not.toBe(posts[0]!.key);
  await expect(page.getByTestId('pwa.syncBar')).toHaveCount(0);

  await context.setOffline(true);
  await expect(page.getByTestId('field.network')).toHaveText('Offline');
  await fillLead(page, 'Unwanted Synthetic', '9800000008');
  await page.getByTestId('field.lead.save').click();
  await page.getByTestId('pwa.syncBar.view').click();
  await page.getByTestId(/^pwa\.failure\.discard\./).click();
  await expect(page.getByTestId('pwa.delete.text')).toContainText('Unwanted Synthetic');
  await page.getByTestId('pwa.delete.cancel').click();
  await expect(page.getByTestId('pwa.syncBar')).toContainText('1 waiting');
  await page.getByTestId(/^pwa\.failure\.discard\./).click();
  await page.getByTestId('pwa.delete.confirm').click();
  await expect(page.getByTestId('pwa.syncBar')).toHaveText('Offline');
  await context.setOffline(false);
  await page.waitForTimeout(2000);
  expect(posts.length).toBe(2);
});
