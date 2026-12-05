// P4-04 product variants journey (owner: Dipanshu). On a draft file an RM changes the loan to a balance transfer, which takes no
// loan account number, and adds an insurance line. The API is mocked at the network layer and keeps what it is sent. Synthetic
// data only.
// Run locally: start the web app (npm run dev -w @dsa/web), then
//   PLAYWRIGHT_BASE_URL=http://localhost:5173 npx playwright test e2e/26-product-variants.spec.ts
import { expect, test } from '@playwright/test';
import { json, list, mockApi } from './helpers/api-mock';
import { PERSONAS, setupPersonaSession } from './helpers/mock-session';

const APP = 'app_01JPWE2E000000000000000001';
const NOW = '2026-12-01T05:00:00.000Z';

test('TEST-VAR-E2E-001 an RM makes a draft a balance transfer and adds an insurance line', async ({
  page,
}) => {
  const rm = { ...PERSONAS.rm! };
  await setupPersonaSession(page, rm);
  let application: Record<string, unknown> = {
    id: APP,
    customerId: 'cust_01JPWE2E00000000000000001',
    leadId: null,
    branchId: 'MUM01',
    productCategory: 'PL',
    productVersionId: null,
    requestedAmount: '400000.00',
    currency: 'INR',
    tenureMonths: 48,
    purposeCode: 'PERSONAL',
    applicantType: 'SALARIED',
    status: 'DRAFT',
    onHold: false,
    holdReason: null,
    holdUntil: null,
    reworkReason: null,
    salesOwnerId: rm.userId,
    productVariant: 'FRESH',
    topUpOfApplicationId: null,
    balanceTransfer: null,
    opsOwnerId: null,
    opsQueueId: null,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const lines: Record<string, unknown>[] = [];
  const writes = await mockApi(page, {
    [`GET /v1/applications/${APP}`]: (r) => json(r, application, 200, { etag: `"${application.version}"` }),
    [`PATCH /v1/applications/${APP}`]: (r, sent) => {
      application = { ...application, ...sent.body, version: Number(application.version) + 1 };
      return json(r, application, 200, { etag: `"${application.version}"` });
    },
    [`GET /v1/applications/${APP}/insurance-lines`]: (r) => json(r, list(lines)),
    [`POST /v1/applications/${APP}/insurance-lines`]: (r, sent) => {
      const line = {
        id: 'ins_01JPWE2E000000000000000001',
        applicationId: APP,
        commissionCategory: 'INS_CREDIT_LIFE',
        createdAt: NOW,
        ...sent.body,
      };
      lines.push(line);
      return json(r, line, 201);
    },
  });

  await page.goto(`/applications/${APP}?step=draft`);
  await expect(page.getByTestId('applications.variant.summary')).toContainText('Fresh loan');
  await page.getByTestId('applications.variant.edit').click();
  await page.getByTestId('applications.variant.type').click();
  await page.getByRole('option', { name: 'Balance transfer' }).click();
  // No field asks for a loan account number.
  await expect(page.getByTestId('applications.variant').getByLabel(/account number/i)).toHaveCount(0);
  await page.getByTestId('applications.variant.lender').fill('Synthetic Old Bank');
  await page.getByTestId('applications.variant.outstanding').fill('400000');
  await page.getByTestId('applications.variant.emi').fill('11500');
  await page.getByTestId('applications.variant.monthsPaid').fill('18');
  await page.getByTestId('applications.variant-card').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => writes.filter((w) => w.method === 'PATCH').length).toBe(1);
  const patch = writes.find((w) => w.method === 'PATCH')!;
  expect(patch.headers['if-match']).toBe('"1"');
  expect(patch.body).toMatchObject({
    productVariant: 'BALANCE_TRANSFER',
    balanceTransfer: {
      existingLenderName: 'Synthetic Old Bank',
      outstandingPrincipal: { amount: '400000.00', currency: 'INR' },
      monthsPaid: 18,
    },
  });
  await expect(page.getByTestId('applications.variant.summary')).toContainText('Synthetic Old Bank');

  await page.getByTestId('applications.insurance.premium').fill('8500');
  await page.getByTestId('applications.insurance.provider').fill('Synthetic Life Insurance');
  await page.getByTestId('applications.insurance.add').click();
  await expect(page.getByTestId('applications.insurance.line.ins_01JPWE2E000000000000000001')).toContainText(
    'Synthetic Life Insurance',
  );
  await expect(page.getByTestId('applications.insurance.total')).toContainText('8,500');
  expect(writes.find((w) => w.method === 'POST')!.headers['idempotency-key']).toBeTruthy();
});
