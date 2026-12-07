// P1-04 lender policy and matching journey (owner: Dipanshu). The API is mocked at the network layer. Synthetic data only.
//   1. The owner drafts a lender credit policy, with its document profile.
//   2. On an application, the match is run; the eligible lender comes first with its amount and EMI, the other says why not, and
//      "Create lender case" opens a case with the lender's current empanelment.
// Run locally: start the web app (npm run dev -w @dsa/web), then
//   PLAYWRIGHT_BASE_URL=http://localhost:5173 npx playwright test e2e/23-lender-matching.spec.ts
import { expect, test } from '@playwright/test';
import { json, list, mockApi } from './helpers/api-mock';
import { PERSONAS, setupPersonaSession } from './helpers/mock-session';

const LENDER = 'lnd_01JPWE2E000000000000000001';
const LENDER_B = 'lnd_01JPWE2E000000000000000002';
const PRODUCT = 'prd_01JPWE2E000000000000000001';
const VERSION = 'prv_01JPWE2E000000000000000001';
const APP = 'app_01JPWE2E000000000000000001';
const NOW = '2026-12-01T05:00:00.000Z';
const inr = (amount: string) => ({ amount, currency: 'INR' });

const owner = {
  ...PERSONAS.orgOwner!,
  permissions: [
    ...PERSONAS.orgOwner!.permissions,
    'lender.read',
    'product.read',
    'lender_policy.read',
    'lender_policy.manage',
    'lender_match.run',
    'lender_case.read',
    'lender_case.submit',
  ],
};

const application = {
  id: APP,
  customerId: 'cust_01JPWE2E00000000000000001',
  leadId: null,
  branchId: 'MUM01',
  productCategory: 'PL',
  productVersionId: VERSION,
  requestedAmount: '500000.00',
  currency: 'INR',
  tenureMonths: 46,
  purposeCode: 'PERSONAL',
  applicantType: 'SALARIED',
  status: 'READY_FOR_SUBMISSION',
  onHold: false,
  holdReason: null,
  holdUntil: null,
  reworkReason: null,
  salesOwnerId: owner.userId,
  productVariant: 'FRESH',
  topUpOfApplicationId: null,
  balanceTransfer: null,
  opsOwnerId: null,
  opsQueueId: null,
  version: 3,
  createdAt: NOW,
  updatedAt: NOW,
};

const inputs = {
  requestedAmount: inr('500000.00'),
  tenureMonths: 46,
  monthlyIncome: inr('60000.00'),
  monthlyObligations: inr('10000.00'),
  ageYears: 36,
  pincode: '411001',
  bureauScore: 742,
  collateralValue: null,
  employmentType: 'SALARIED',
  constitution: null,
  vintageMonths: 40,
};

const result = (over: Record<string, unknown>) => ({
  rank: 1,
  policyId: 'lpo_01JPWE2E000000000000000001',
  lenderId: LENDER,
  lenderName: 'Synthetic Bank A',
  productVersionId: VERSION,
  productName: 'Synthetic Personal Loan',
  outcome: 'ELIGIBLE',
  reasons: [],
  missingFields: [],
  eligibleAmount: inr('500000.00'),
  limitedBy: 'REQUESTED',
  emiMin: inr('13613.88'),
  emiMax: inr('13613.88'),
  foirBps: 3936,
  processingFee: inr('5000.00'),
  rateMinBps: 1200,
  rateMaxBps: 1200,
  ...over,
});

const run = {
  id: 'lmr_01JPWE2E000000000000000001',
  applicationId: APP,
  evaluatedAt: NOW,
  inputs,
  inputsHash: `sha256:${'0'.repeat(64)}`,
  policyCount: 2,
  eligibleCount: 1,
  results: [
    result({}),
    result({
      rank: 2,
      policyId: 'lpo_01JPWE2E000000000000000002',
      lenderId: LENDER_B,
      lenderName: 'Synthetic Bank B',
      outcome: 'NOT_ELIGIBLE',
      reasons: ['BUREAU_SCORE_BELOW_MIN'],
      eligibleAmount: null,
      limitedBy: null,
      emiMin: null,
      emiMax: null,
      foirBps: null,
      processingFee: null,
    }),
  ],
  createdBy: owner.userId,
};

test('TEST-LMR-E2E-001 the owner drafts a lender credit policy with its document profile', async ({
  page,
}) => {
  await setupPersonaSession(page, owner);
  const writes = await mockApi(page, {
    [`GET /v1/lenders/${LENDER}`]: (r) =>
      json(r, {
        id: LENDER,
        name: 'Synthetic Bank A',
        type: 'NBFC',
        status: 'ACTIVE',
        version: 0,
        createdAt: NOW,
      }),
    [`GET /v1/lenders/${LENDER}/pack-profile`]: (r) =>
      json(r, {
        lenderId: LENDER,
        isDefault: true,
        documentOrder: [],
        filenamePattern: '{seq}_{docType}',
        mergePdf: false,
        version: 0,
        updatedAt: null,
        updatedBy: null,
      }),
    'GET /v1/products': (r) =>
      json(r, list([{ id: PRODUCT, lenderId: LENDER, name: 'Synthetic Personal Loan', category: 'PL' }])),
    [`GET /v1/products/${PRODUCT}/versions`]: (r) =>
      json(
        r,
        list([
          {
            id: VERSION,
            productId: PRODUCT,
            versionNo: 1,
            status: 'ACTIVE',
            amountMin: '50000',
            amountMax: '1500000',
            tenureMinMonths: 12,
            tenureMaxMonths: 60,
          },
        ]),
      ),
    'GET /v1/lender-policies': (r) => json(r, list([])),
    'POST /v1/lender-policies': (r, sent) =>
      json(
        r,
        {
          ...sent.body,
          id: 'lpo_01JPWE2E000000000000000009',
          status: 'DRAFT',
          versionNo: 1,
          version: 0,
          editors: [owner.userId],
        },
        201,
      ),
  });

  await page.goto(`/lenders/${LENDER}`);
  await page.getByRole('button', { name: 'New policy draft' }).click();
  await page.getByTestId('lenderPolicy.field.product').locator('xpath=..').getByRole('combobox').click();
  await page.getByRole('option', { name: /Synthetic Personal Loan/ }).click();
  await page
    .getByTestId('lenderPolicy.field.productVersionId')
    .locator('xpath=..')
    .getByRole('combobox')
    .click();
  await page.getByRole('option', { name: /^v1/ }).click();
  await page.getByTestId('lenderPolicy.field.rateMin').fill('12');
  await page.getByTestId('lenderPolicy.field.rateMax').fill('14');
  await page.getByTestId('lenderPolicy.field.foirCap').fill('50');
  await page.getByTestId('lenderPolicy.field.minBureauScore').fill('700');
  await page.getByTestId('lenderPolicy.field.documentProfileId').fill('PL-SALARIED-DOCS');
  await page.getByTestId('lenderPolicy.field.effectiveFrom').fill('2026-12-01');
  await page.getByTestId('lenderPolicy.save').click();

  await expect(page.getByTestId('lenderPolicy.dialog')).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]!.headers['idempotency-key']).toBeTruthy();
  expect(writes[0]!.body).toMatchObject({
    lenderId: LENDER,
    productVersionId: VERSION,
    rateMinBps: 1200,
    rateMaxBps: 1400,
    foirCapBps: 5000,
    minBureauScore: 700,
    documentProfileId: 'PL-SALARIED-DOCS',
  });
});

test('TEST-LMR-E2E-002 a lender match is run on an application and the eligible lender gets a case in one click', async ({
  page,
}) => {
  await setupPersonaSession(page, owner);
  let matched = false;
  const writes = await mockApi(page, {
    [`GET /v1/applications/${APP}`]: (r) => json(r, application, 200, { etag: '"3"' }),
    [`GET /v1/applications/${APP}/lender-matches/inputs`]: (r) =>
      json(r, { applicationId: APP, inputs, sources: {}, borrowers: [], collateralItems: 0 }),
    [`GET /v1/applications/${APP}/lender-matches/latest`]: (r) =>
      matched
        ? json(r, run)
        : json(
            r,
            {
              error: {
                code: 'NOT_FOUND',
                message: 'No run yet.',
                httpStatus: 404,
                correlationId: 'e2e',
                details: [],
                retryable: false,
              },
            },
            404,
          ),
    [`POST /v1/applications/${APP}/lender-matches`]: (r) => {
      matched = true;
      return json(r, run, 201);
    },
    [`GET /v1/lenders/${LENDER}/empanelments`]: (r) =>
      json(
        r,
        list([
          {
            id: 'emp_01JPWE2E000000000000000001',
            status: 'ACTIVE',
            permittedCategories: ['PL'],
            validFrom: '2026-01-01',
            validTo: null,
          },
        ]),
      ),
    [`GET /v1/applications/${APP}/lender-cases`]: (r) => json(r, list([])),
    [`POST /v1/applications/${APP}/lender-cases`]: (r) =>
      json(r, { id: 'lcs_01JPWE2E000000000000000001', status: 'DRAFT' }, 201),
  });

  await page.goto(`/applications/${APP}?step=ready`);
  await expect(page.getByTestId('lenderMatches.empty')).toBeVisible();
  await page.getByTestId('lenderMatches.run').click();

  await expect(page.getByTestId('lenderMatches.results')).toContainText('1 of 2 lender policies eligible');
  await expect(page.getByTestId('lenderMatches.results')).toContainText('Synthetic Bank A');
  await expect(page.getByTestId('lenderMatches.results')).toContainText('13,613.88');
  await expect(page.getByTestId('lenderMatches.outcome.lpo_01JPWE2E000000000000000002')).toHaveText(
    'Not eligible',
  );
  await expect(page.getByTestId('lenderMatches.createCase.lpo_01JPWE2E000000000000000002')).toHaveCount(0);

  await page.getByTestId('lenderMatches.createCase.lpo_01JPWE2E000000000000000001').click();
  await expect.poll(() => writes.filter((w) => w.path.endsWith('/lender-cases')).length).toBe(1);
  expect(writes.find((w) => w.path.endsWith('/lender-cases'))!.body).toMatchObject({
    lenderId: LENDER,
    productVersionId: VERSION,
    empanelmentId: 'emp_01JPWE2E000000000000000001',
  });
});

test('TEST-LMR-E2E-003 a letter typed into a rate box is refused with a warning, and the mandatory boxes carry a *', async ({
  page,
}) => {
  await setupPersonaSession(page, owner);
  await mockApi(page, {
    [`GET /v1/lenders/${LENDER}`]: (r) =>
      json(r, {
        id: LENDER,
        name: 'Synthetic Bank A',
        type: 'NBFC',
        status: 'ACTIVE',
        version: 0,
        createdAt: NOW,
      }),
    [`GET /v1/lenders/${LENDER}/pack-profile`]: (r) =>
      json(r, {
        lenderId: LENDER,
        isDefault: true,
        documentOrder: [],
        filenamePattern: '{seq}_{docType}',
        mergePdf: false,
        version: 0,
        updatedAt: null,
        updatedBy: null,
      }),
    'GET /v1/products': (r) =>
      json(r, list([{ id: PRODUCT, lenderId: LENDER, name: 'Synthetic Personal Loan', category: 'PL' }])),
    'GET /v1/lender-policies': (r) => json(r, list([])),
  });

  await page.goto(`/lenders/${LENDER}`);
  await page.getByRole('button', { name: 'New policy draft' }).click();
  const dialog = page.getByTestId('lenderPolicy.dialog');
  await expect(dialog).toBeVisible();

  // Product, Product version, Lowest rate, Highest rate and Effective from are mandatory.
  await expect(dialog.locator('label .MuiFormLabel-asterisk')).toHaveCount(5);
  await expect(dialog).toContainText('Fields marked * are required.');

  // Typing letters: they never reach the box, and the warning says why (until the next valid key).
  const rateMin = page.getByTestId('lenderPolicy.field.rateMin');
  await rateMin.pressSequentially('10a');
  await expect(rateMin).toHaveValue('10');
  await expect(dialog.getByRole('status').filter({ hasText: 'Alphabets are not allowed' })).toBeVisible();
  // The next valid keystroke clears the warning.
  await rateMin.pressSequentially('.5');
  await expect(rateMin).toHaveValue('10.5');
  await expect(dialog.getByRole('status')).toHaveCount(0);

  // The same for a whole-number box (bureau score) and a list box (pincodes).
  const score = page.getByTestId('lenderPolicy.field.minBureauScore');
  await score.pressSequentially('74x');
  await expect(score).toHaveValue('74');
  await expect(dialog.getByRole('status').filter({ hasText: 'Alphabets are not allowed' })).toBeVisible();
  await score.blur();
  await expect(dialog.getByRole('status')).toHaveCount(0);
  const pins = page.getByTestId('lenderPolicy.field.serviceablePincodes');
  await pins.pressSequentially('411, 560abc');
  await expect(pins).toHaveValue('411, 560');
  await expect(dialog.getByRole('status').filter({ hasText: 'Alphabets are not allowed' })).toBeVisible();

  // Saving with the mandatory boxes empty names each one.
  await page.getByTestId('lenderPolicy.save').click();
  await expect(dialog).toContainText('Pick a product.');
  await expect(dialog).toContainText('Pick a product version.');
  await expect(dialog).toContainText('Required.');
  await expect(dialog).toContainText('Pick the date the policy starts.');
});
