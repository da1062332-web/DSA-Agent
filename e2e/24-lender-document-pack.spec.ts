// P2-04 lender document pack journey (owner: Dipanshu). The API is mocked at the network layer. Synthetic data only.
//   1. The owner sets a lender's pack profile to merge into one PDF; the lender page says so.
//   2. Loan operations open a case with a frozen package and download the pack; the saved file takes the API's name.
// Run locally: start the web app (npm run dev -w @dsa/web), then
//   PLAYWRIGHT_BASE_URL=http://localhost:5173 npx playwright test e2e/24-lender-document-pack.spec.ts
import { expect, test } from '@playwright/test';
import { json, list, mockApi } from './helpers/api-mock';
import { PERSONAS, setupPersonaSession } from './helpers/mock-session';

const LENDER = 'lnd_01JPWE2E000000000000000001';
const CASE = 'lcs_01JPWE2E000000000000000001';
const APP = 'app_01JPWE2E000000000000000001';
const NOW = '2026-12-01T05:00:00.000Z';

test('TEST-PACK-E2E-001 the pack profile is set to one merged PDF', async ({ page }) => {
  const owner = {
    ...PERSONAS.orgOwner!,
    permissions: [...PERSONAS.orgOwner!.permissions, 'lender.read', 'config.manage'],
  };
  await setupPersonaSession(page, owner);
  let profile = {
    lenderId: LENDER,
    isDefault: false,
    documentOrder: ['PAN', 'BANK_STATEMENT'],
    filenamePattern: '{seq}_{docType}',
    mergePdf: false,
    version: 2,
    updatedAt: NOW,
    updatedBy: owner.userId,
  };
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
      json(r, profile, 200, { etag: `"${profile.version}"` }),
    [`PUT /v1/lenders/${LENDER}/pack-profile`]: (r, sent) => {
      profile = { ...profile, ...(sent.body as object), version: profile.version + 1 };
      return json(r, profile, 200, { etag: `"${profile.version}"` });
    },
    'GET /v1/document-types': (r) =>
      json(
        r,
        list([
          { code: 'PAN', name: 'PAN card' },
          { code: 'BANK_STATEMENT', name: 'Bank statement' },
        ]),
      ),
  });

  await page.goto(`/lenders/${LENDER}`);
  await expect(page.getByTestId('lenderPack.format')).toHaveText('ZIP of separate files');
  await page.getByTestId('lenderPack.edit').click();
  await page.getByTestId('lenderPack.mergePdf').check();
  await page.getByTestId('lenderPack.save').click();

  await expect(page.getByTestId('lenderPack.format')).toHaveText('One merged PDF');
  expect(writes).toHaveLength(1);
  expect(writes[0]!.headers['if-match']).toBe('"2"');
  expect(writes[0]!.body).toEqual({
    documentOrder: ['PAN', 'BANK_STATEMENT'],
    filenamePattern: '{seq}_{docType}',
    mergePdf: true,
  });
});

test('TEST-PACK-E2E-002 loan operations download the frozen pack under the name the API gives', async ({
  page,
}) => {
  const loanOps = {
    ...PERSONAS.loanOps!,
    permissions: [...PERSONAS.loanOps!.permissions, 'lender_case.read'],
  };
  await setupPersonaSession(page, loanOps);
  let downloads = 0;
  await mockApi(page, {
    [`GET /v1/lender-cases/${CASE}`]: (r) =>
      json(
        r,
        {
          id: CASE,
          tenantId: 'ten_e2e',
          applicationId: APP,
          lenderId: LENDER,
          productVersionId: 'prv_e2e',
          empanelmentId: 'emp_e2e',
          attemptNo: 1,
          status: 'PACKAGE_READY',
          packageId: 'pkg_e2e',
          stalenessFlag: false,
          tags: [],
          lockVersion: 1,
          createdAt: NOW,
          createdBy: loanOps.userId,
          updatedAt: NOW,
          updatedBy: loanOps.userId,
        },
        200,
        { etag: '"1"' },
      ),
    [`GET /v1/lender-cases/${CASE}/package`]: (r) =>
      json(r, {
        id: 'pkg_e2e',
        tenantId: 'ten_e2e',
        lenderCaseId: CASE,
        kind: 'SUBMISSION',
        consentIds: ['cnst_e2e'],
        builtBy: loanOps.userId,
        builtAt: NOW,
        frozenAt: NOW,
        manifestSha256: 'a'.repeat(64),
        manifest: {
          documents: [
            {
              checklistItemId: 'chk_1',
              documentTypeCode: 'PAN',
              documentId: 'doc_1',
              sha256: 'b'.repeat(64),
            },
          ],
          waivers: [],
        },
      }),
    [`GET /v1/lender-cases/${CASE}/pack`]: (r) => {
      downloads += 1;
      return r.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: {
          'content-disposition': `attachment; filename="lender-pack-${CASE}.pdf"`,
          'access-control-expose-headers': 'Content-Disposition',
        },
        body: '%PDF-1.4 synthetic merged pack',
      });
    },
    [`GET /v1/applications/${APP}/bank-analyses/latest`]: (r) =>
      json(
        r,
        {
          error: {
            code: 'NOT_FOUND',
            message: 'None.',
            httpStatus: 404,
            correlationId: 'e2e',
            details: [],
            retryable: false,
          },
        },
        404,
      ),
  });

  await page.goto(`/lender-cases/${CASE}`);
  await page.getByRole('tab', { name: 'Package & Documents' }).click();
  const saved = page.waitForEvent('download');
  await page.getByTestId('lenderPack.download').click();
  expect((await saved).suggestedFilename()).toBe(`lender-pack-${CASE}.pdf`);
  expect(downloads).toBe(1);
});
