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
import { expect, test } from '@playwright/test';
import { PERSONAS, setupPersonaSession } from './helpers/mock-session';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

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
    if (!created.has(key)) created.set(key, { id: `lead_01JPWAE2E${String(created.size + 1).padStart(6, '0')}` });
    if (loseFirstAnswer) {
      loseFirstAnswer = false;
      return route.abort('connectionreset'); // processed by the server, but the phone never hears back
    }
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ ...created.get(key), fullName: 'Sunita Synthetic', state: 'NEW', lockVersion: 0 }),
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
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: false, vapidPublicKey: null }) }),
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
  const probe = () => fetch('https://fonts.googleapis.com/css2?family=Inter', { mode: 'no-cors' }).then(() => 'reached', () => 'failed');
  expect(await page.evaluate(probe)).toBe('failed');

  // No API response was ever stored in Cache Storage.
  const cachedApi = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(r.url);
    return urls.filter((u) => /\/(v1|auth|public|portal)\//.test(new URL(u).pathname));
  });
  expect(cachedApi).toEqual([]);
});
