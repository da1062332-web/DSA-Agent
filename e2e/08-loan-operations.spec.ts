import { test, expect, type Download, type Page } from '@playwright/test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { PERSONAS, apiErrorBody } from './helpers/mock-session';
import { AuthPage, LenderCasePage, SanctionPage } from './pages';

test.describe('Persona 08: Loan Operations (ROLE-LOAN-OPS)', () => {
  // =========================================================================
  // TC-LO-01: Sanction Terms Recording & Tranche Limit Validation
  // (Notion QA Plan Module 08 Steps 7-8, MOD-SNC, MOD-TRN)
  // =========================================================================
  test('TC-LO-01: Sanction Terms Recording & Tranche Limit Validation', async ({ page }) => {
    const authPage = new AuthPage(page);
    const sanctionPage = new SanctionPage(page);

    const mockSanctions: any[] = [];
    const mockTranches: any[] = [];

    await page.route('**/v1/lender-cases/lcs_case_001/sanctions', async (route) => {
      if (route.request().method() === 'POST') {
        const body = JSON.parse(route.request().postData() || '{}');
        const newSanction = {
          id: 'snc_001',
          lenderCaseId: 'lcs_case_001',
          amount: body.amount,
          tenureMonths: body.tenureMonths,
          rateValue: body.rateValue,
          rateType: body.rateType || 'FLOATING',
          status: 'ACTIVE',
          sanctionDate: body.sanctionDate || new Date().toISOString().split('T')[0],
          validUntil: body.validUntil || '2027-10-21',
          createdAt: new Date().toISOString(),
        };
        mockSanctions.push(newSanction);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ data: newSanction }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: mockSanctions }),
        });
      }
    });

    await page.route('**/v1/sanctions/snc_001/tranches', async (route) => {
      if (route.request().method() === 'POST') {
        const body = JSON.parse(route.request().postData() || '{}');
        const newTranche = {
          id: 'trn_001',
          sanctionId: 'snc_001',
          trancheNo: 1,
          amount: body.amount,
          disbursedOn: body.disbursedOn || new Date().toISOString().split('T')[0],
          status: 'RECORDED',
          utrMasked: 'UTR***9999',
          loanAccountMasked: 'LA***5544',
          recordedBy: 'usr_loanops_01',
          createdAt: new Date().toISOString(),
        };
        mockTranches.push(newTranche);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ data: newTranche }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: mockTranches }),
        });
      }
    });

    await authPage.loginAs(PERSONAS.loanOps, '/sanctions/lcs_case_001');
    await sanctionPage.showBanner(
      'Recording Loan Sanction Terms',
      'To set approved loan amounts, interest rates, and enforce disbursement tranche limits',
    );
    await sanctionPage.pause(1500);

    // 1. Verify Sanctions Panel loaded
    await sanctionPage.showBanner('Sanctions Workspace', 'Loading lender case sanction management');
    await expect(sanctionPage.sanctionsPanel).toBeVisible();

    // 2. Open Record Sanction Dialog
    await sanctionPage.showBanner('Open Record Sanction', 'Opening sanction term sheet modal');
    await expect(sanctionPage.openRecordSanctionBtn).toBeVisible();
    await sanctionPage.click(sanctionPage.openRecordSanctionBtn, 1500);

    // 3. Test Sanction field validations (amount = 0, tenure = 0, rate > 100%)
    await sanctionPage.showBanner(
      'Sanction Validation Check',
      'Testing zero amount, zero tenure & excessive rate',
    );
    await sanctionPage.sanctionAmountInput.fill('0');
    await sanctionPage.sanctionTenureInput.fill('0');
    await sanctionPage.sanctionRateInput.fill('150');

    await sanctionPage.click(sanctionPage.saveSanctionBtn);

    await expect(page.getByText('Sanction amount must be greater than zero.')).toBeVisible();
    await expect(page.getByText('Tenure must be at least 1 month.')).toBeVisible();
    await expect(page.getByText('Interest rate must be between 0.01% and 100%.')).toBeVisible();
    await sanctionPage.pause(1500);

    // 4. Fill valid Notion QA Sanction Details
    await sanctionPage.showBanner('Fill Valid Sanction Terms', 'Sanction ₹15,00,000 at 9.25% for 180 months');
    await sanctionPage.type(sanctionPage.sanctionAmountInput, '1500000');
    await sanctionPage.type(sanctionPage.sanctionTenureInput, '180');
    await sanctionPage.type(sanctionPage.sanctionRateInput, '9.25');
    await sanctionPage.pause(1200);

    await sanctionPage.showBanner('Save Sanction Offer', 'Persisting approved sanction terms');
    await sanctionPage.click(sanctionPage.saveSanctionBtn, 2000);

    // Verify Sanction recorded
    await sanctionPage.showBanner('Sanction Recorded', 'Sanction ₹15,00,000 active in case overview');
    await expect(page.getByRole('heading', { name: '₹15,00,000' }).first()).toBeVisible();
    await sanctionPage.pause(1500);

    // 5. Open Record Tranche Dialog
    await sanctionPage.showBanner('Open Record Tranche', 'Opening disbursement tranche dialog');
    await expect(sanctionPage.openRecordTrancheBtn).toBeVisible();
    await sanctionPage.click(sanctionPage.openRecordTrancheBtn, 1500);

    // 6. Test Tranche validation: amount exceeding remaining limit
    await sanctionPage.showBanner(
      'Tranche Limit Validation',
      'Attempting tranche ₹20,00,000 (exceeds ₹15L limit)',
    );
    await sanctionPage.trancheAmountInput.fill('2000000');
    if (await sanctionPage.saveTrancheBtn.isEnabled()) {
      await sanctionPage.click(sanctionPage.saveTrancheBtn);
      await expect(page.getByText(/exceed remaining limit/i)).toBeVisible();
    }
    await sanctionPage.pause(1500);

    // Fill valid tranche details
    await sanctionPage.showBanner(
      'Fill Valid Tranche',
      'Tranche #1 ₹7,50,000 (no UTR or loan account: ADR-4D-10)',
    );
    await sanctionPage.type(sanctionPage.trancheAmountInput, '750000');
    await sanctionPage.pause(1200);

    await sanctionPage.showBanner('Submit Tranche', 'Recording disbursement evidence');
    await sanctionPage.click(sanctionPage.saveTrancheBtn, 2000);

    // Verify Tranche rendered in table
    await sanctionPage.showBanner(
      'Tranche #1 Recorded',
      'Status: RECORDED (Pending dual-control verification)',
    );
    await expect(page.getByRole('cell', { name: '₹7,50,000' })).toBeVisible();
    await expect(page.getByText('#1')).toBeVisible();
    await expect(page.getByText('RECORDED')).toBeVisible();
    await sanctionPage.pause(2500);
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-02 QA-OPS-002: SOD-04 — the user who recorded a tranche cannot verify it
  // (Notion Roles §4 SOD-04: verified_by <> recorded_by; QA plan Module 08 step 9)
  // ROLE-TENANT-ADMIN holds both disbursement.record and disbursement.verify (Notion Roles §7), so the verify action is
  // offered to it and only the maker-checker rule can stop it. An independent ROLE-FINANCE-EXEC (the SOD-04 checker) is
  // then offered the same action enabled.
  // =========================================================================
  test('TC-LO-02 QA-OPS-002: SOD-04 recorder cannot verify own tranche even holding disbursement.verify', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const sanctionPage = new SanctionPage(page);

    const sanction = {
      id: 'snc_002',
      lenderCaseId: 'lcs_case_002',
      amount: 1000000,
      tenureMonths: 120,
      rateValue: 8.5,
      rateType: 'FLOATING',
      status: 'ACTIVE',
      sanctionDate: new Date().toISOString().split('T')[0],
      validUntil: '2027-10-21',
      createdAt: new Date().toISOString(),
    };

    const mockTranche = {
      id: 'trn_sod_001',
      sanctionId: 'snc_002',
      trancheNo: 1,
      amount: 500000,
      disbursedOn: new Date().toISOString().split('T')[0],
      status: 'RECORDED',
      utrMasked: 'UTR***1111',
      loanAccountMasked: 'LA***9999',
      recordedBy: PERSONAS.tenantAdmin.userId, // the maker is the Tenant Admin
      createdAt: new Date().toISOString(),
    };

    await page.route('**/v1/lender-cases/lcs_case_002/sanctions', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [sanction] }),
      });
    });

    await page.route('**/v1/sanctions/snc_002/tranches', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [mockTranche] }),
      });
    });

    // 1. Maker: the Tenant Admin recorded tranche #1 and holds disbursement.verify
    await authPage.loginAs(PERSONAS.tenantAdmin, '/sanctions/lcs_case_002');
    await sanctionPage.showBanner(
      'Maker-Checker Dual Control',
      'Tranche recorder holds disbursement.verify but is the maker',
    );
    const verifyBtn = sanctionPage.getVerifyTrancheBtn('trn_sod_001');
    await expect(verifyBtn).toBeVisible();
    await expect(verifyBtn).toBeDisabled();
    await expect(verifyBtn).toHaveText('SOD Lock');
    await expect(verifyBtn).toHaveAttribute('title', 'Segregation of duties: Creator cannot verify');
    await sanctionPage.pause(2000);
    await authPage.logout();

    // 2. Checker: an independent Finance Executive is offered the same action, enabled
    await authPage.loginAs(PERSONAS.financeExec, '/sanctions/lcs_case_002');
    await sanctionPage.showBanner(
      'Independent Checker',
      'Finance Executive may verify a tranche someone else recorded',
    );
    await expect(verifyBtn).toBeVisible();
    await expect(verifyBtn).toBeEnabled();
    await expect(verifyBtn).toHaveText('Verify');
    await sanctionPage.pause(2000);
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-03: Downstream Segregation of Duties (SoD) & Access Boundaries
  // (Notion Architecture SoD Boundaries: Denies Rule Publishing & Payout Approvals)
  // =========================================================================
  test('TC-LO-03: Downstream Segregation of Duties (SoD) & Access Boundaries', async ({ page }) => {
    const authPage = new AuthPage(page);
    const sanctionPage = new SanctionPage(page);

    await authPage.loginAs(PERSONAS.loanOps, '/rules');
    await sanctionPage.showBanner(
      'Restricting Loan Operations Routes',
      'To prevent Loan Operations staff from accessing rule engines or finance payouts',
    );
    await sanctionPage.pause(1200);

    // 1. Verify Loan Operations cannot access Rules Authoring / Publishing
    await sanctionPage.showBanner('Route Guard: Rules', 'Navigating to /rules (Expect 403 Forbidden)');
    await expect(page.getByText('You do not have permission to access this page.')).toBeVisible();
    await sanctionPage.pause(1500);

    // 2. Verify Loan Operations cannot access Commission Approvals / Payouts
    await sanctionPage.showBanner(
      'Route Guard: Commission',
      'Navigating to /commission (Expect 403 Forbidden)',
    );
    await sanctionPage.goto('/commission');
    await expect(page.getByText('You do not have permission to access this page.')).toBeVisible();
    await sanctionPage.pause(1500);

    await sanctionPage.showBanner(
      'Route Guard: Approvals',
      'Navigating to /approvals (Expect 403 Forbidden)',
    );
    await sanctionPage.goto('/approvals');
    await expect(page.getByText('You do not have permission to access this page.')).toBeVisible();
    await sanctionPage.showBanner(
      'Access Boundaries Enforced',
      'Loan Operations restricted strictly to origination',
    );
    await sanctionPage.pause(2000);
    await authPage.logout();
  });

  // =========================================================================
  // Lender case journey (QA plan Module 08 steps 1-6; Notion Roles §3 phase 4, §5 step-up for lender_case.submit)
  // Fixtures follow the QA plan test data: APP-QA-001 → app_qa_001, CUST-QA-001, LND-QA-001, INR 300000 over 36 months,
  // starting state READY_FOR_SUBMISSION.
  // =========================================================================
  const APP_ID = 'app_qa_001';
  const CASE_ID = 'lcs_qa_001';
  const QUERY_ID = 'lqry_qa_001';
  const LENDER_NAME = 'QA Synthetic Lender One';

  type CaseState = {
    status: string;
    lockVersion: number;
    submittedAt: string | null;
    lenderReference: string | null;
  };

  const lenderCase = (s: CaseState) => ({
    id: CASE_ID,
    tenantId: 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
    applicationId: APP_ID,
    lenderId: 'lnd_qa_001',
    productVersionId: 'pv_qa_001',
    empanelmentId: 'emp_qa_001',
    attemptNo: 1,
    status: s.status,
    lenderReference: s.lenderReference,
    submissionChannel: s.submittedAt ? 'PORTAL' : null,
    submittedAt: s.submittedAt,
    packageId: s.status === 'DRAFT' ? null : 'pkg_qa_001',
    statusSource: 'MANUAL',
    lastStatusAt: null,
    declineReasonCode: null,
    stalenessFlag: false,
    tags: [],
    lockVersion: s.lockVersion,
    createdAt: new Date().toISOString(),
    createdBy: 'usr_loanops_01',
    updatedAt: new Date().toISOString(),
    updatedBy: 'usr_loanops_01',
  });

  const PACK_FILE = 'address-proof.pdf';
  const PACK_FILE_TEXT = 'synthetic address proof (QA)';
  const APPLICATION_FILE = '00-APP-QA_001-application.pdf';

  /**
   * The API's pack of a case's locked documents (GET /v1/lender-cases/{id}/pack): a ZIP with one synthetic file. Every request is
   * recorded. With `refuse` the API answers 409, as it does for a case whose package is not locked.
   */
  async function mockPack(page: Page, refuse = false): Promise<string[]> {
    const requests: string[] = [];
    await page.route(`**/v1/lender-cases/${CASE_ID}/pack`, async (route) => {
      requests.push(route.request().url());
      if (refuse) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: apiErrorBody('INVALID_STATE', 409, 'The submission package is not locked yet.'),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/zip',
        headers: { 'Content-Disposition': `attachment; filename="lender-pack-${CASE_ID}.zip"` },
        body: Buffer.from(zipSync({ [PACK_FILE]: strToU8(PACK_FILE_TEXT) })),
      });
    });
    return requests;
  }

  /** The saved full package: named for the application, the banking partner and the attempt; the application PDF first. */
  async function expectFullPackage(download: Download) {
    expect(download.suggestedFilename()).toBe('APP-QA_001-qa-synthetic-lender-one-attempt-1-package.zip');
    const files = unzipSync(new Uint8Array(await readFile((await download.path()) as string)));
    expect(Object.keys(files)).toEqual([APPLICATION_FILE, PACK_FILE]);
    expect(Buffer.from(files[APPLICATION_FILE]!.slice(0, 5)).toString()).toBe('%PDF-');
    expect(Buffer.from(files[PACK_FILE]!).toString()).toBe(PACK_FILE_TEXT);
  }

  /** The application workspace for APP-QA-001: application, checklist, lenders and the lender attempts list. */
  async function mockApplicationWorkspace(page: Page, state: CaseState, checklistComplete = true) {
    await page.route(`**/v1/applications/${APP_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: { ETag: '"5"' },
        contentType: 'application/json',
        body: JSON.stringify({
          id: APP_ID,
          customerId: 'cus_qa_001',
          branchId: 'MUM01',
          productCategory: 'PERSONAL_LOAN',
          productVersionId: 'pv_qa_001',
          requestedAmount: '300000.00',
          currency: 'INR',
          tenureMonths: 36,
          purposeCode: 'PERSONAL_NEEDS',
          applicantType: 'SALARIED',
          status: 'READY_FOR_SUBMISSION',
          onHold: false,
          holdReason: null,
          holdUntil: null,
          salesOwnerId: 'usr_rm_01',
          opsOwnerId: 'usr_loanops_01',
          opsQueueId: null,
          version: 5,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
      });
    });
    const item = (id: string, documentTypeCode: string, status: string) => ({
      id,
      applicationId: APP_ID,
      partyId: 'cus_qa_001',
      documentTypeCode,
      ordinal: 1,
      mandatory: true,
      requiredCount: 1,
      periodMonths: null,
      status,
      rejectReason: null,
      attestationNote: null,
      reviewedBy: status === 'ACCEPTED' ? 'usr_verifier_01' : null,
      reviewedAt: null,
      documentId: status === 'PENDING' ? null : `doc_${id}`,
      sourceDecisionId: 'dec_qa_001',
      version: 1,
    });
    await page.route(`**/v1/applications/${APP_ID}/checklist**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            item('chk_qa_address_001', 'ADDRESS_PROOF', 'ACCEPTED'),
            item('chk_qa_income_001', 'INCOME_PROOF', checklistComplete ? 'ACCEPTED' : 'PENDING'),
          ],
          summary: {
            total: 2,
            mandatory: 2,
            outstandingMandatory: checklistComplete ? 0 : 1,
            accepted: checklistComplete ? 2 : 1,
            rejected: 0,
            expired: 0,
            complete: checklistComplete,
          },
        }),
      });
    });
    // Eligibility: no check has been run, the figures are empty, and the history is empty.
    await page.route(`**/v1/applications/${APP_ID}/eligibility-assessments**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, limit: 50 } }),
      });
    });
    await page.route(`**/v1/applications/${APP_ID}/eligibility-assessments/latest`, async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'NOT_FOUND',
            message: 'No eligibility assessment has been run for this application.',
            httpStatus: 404,
            correlationId: 'e2e',
            details: [],
            retryable: false,
          },
        }),
      });
    });
    await page.route(`**/v1/applications/${APP_ID}/eligibility-inputs**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          applicationId: APP_ID,
          declaredMonthlyIncome: null,
          declaredIncomeSource: null,
          declaredAt: null,
          verifiedMonthlyIncome: null,
          verifiedAt: null,
          credit: null,
          creditEntryEnabled: false,
          version: 0,
        }),
      });
    });
    await page.route(`**/v1/applications/${APP_ID}/lender-cases**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [lenderCase(state)] }),
      });
    });
    await page.route('**/v1/lenders**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'lnd_qa_001', name: LENDER_NAME, status: 'ACTIVE' }] }),
      });
    });
    await page.route('**/v1/products**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });
    // The loan-file page (2026-11-28) also reads the parties, collateral, status history and product version. Unmocked, they
    // would reach the real API with the fake token, get 401 and sign the persona out.
    const json = (body: unknown) => ({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
    await page.route(`**/v1/applications/${APP_ID}/parties**`, async (route) => {
      await route.fulfill(
        json({
          data: [
            {
              id: 'pty_qa_001',
              customerId: 'cus_qa_001',
              role: 'PRIMARY',
              partyType: 'INDIVIDUAL',
              relationshipToPrimary: null,
              removedAt: null,
              createdAt: new Date().toISOString(),
            },
          ],
          meta: { nextCursor: null, limit: 1 },
        }),
      );
    });
    await page.route(`**/v1/applications/${APP_ID}/collateral**`, async (route) => {
      await route.fulfill(json({ data: [], meta: { nextCursor: null, limit: 20 } }));
    });
    await page.route(`**/v1/applications/${APP_ID}/status-history**`, async (route) => {
      await route.fulfill(
        json({
          data: [
            {
              id: 'ash_qa_001',
              fromStatus: null,
              toStatus: 'DRAFT',
              fromSubStatus: null,
              toSubStatus: null,
              transitionCode: 'CREATE',
              reason: 'CONVERSION',
              actorId: 'usr_rm_01',
              causedByLenderCaseId: null,
              occurredAt: new Date().toISOString(),
            },
          ],
          meta: { nextCursor: null, limit: 200 },
        }),
      );
    });
    await page.route('**/v1/product-versions/**', async (route) => {
      await route.fulfill(json({ id: 'pv_qa_001', productId: 'prd_qa_001', versionNo: 1 }));
    });
  }

  /**
   * Step-up needs a second factor. The web app skips the TOTP dialog when the API says second factors are off (a local API with
   * SUPABASE_MFA_ENABLED=false) or when the session is marked "project has none", which the persona login seeds. Call before the
   * login to report them on, then call `allowStepUp` after the login.
   */
  async function secondFactorOn(page: Page) {
    await page.route('**/public/v1/auth/config', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ mfaEnabled: true }),
      });
    });
  }
  async function allowStepUp(page: Page) {
    await page.evaluate(() => sessionStorage.setItem('dsa_mfa_project', 'enabled'));
  }

  // =========================================================================
  // TC-LO-04 QA-OPS-001: review completeness, build the package and submit the lender case with fresh step-up
  // (QA plan Module 08 steps 1-4; lender_case.submit is elevated, Notion Roles §5)
  // =========================================================================
  test('TC-LO-04 QA-OPS-001: package and submit lender case after completeness review with step-up', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = { status: 'DRAFT', lockVersion: 1, submittedAt: null, lenderReference: null };
    await mockApplicationWorkspace(page, state);
    const packRequests = await mockPack(page);

    const packageIfMatch: (string | undefined)[] = [];
    await page.route(`**/v1/lender-cases/${CASE_ID}/package`, async (route) => {
      packageIfMatch.push(route.request().headers()['if-match']);
      Object.assign(state, { status: 'PACKAGE_READY', lockVersion: 2 });
      await route.fulfill({
        status: 200,
        headers: { ETag: '"2"' },
        contentType: 'application/json',
        body: JSON.stringify({
          package: {
            id: 'pkg_qa_001',
            tenantId: 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
            lenderCaseId: CASE_ID,
            kind: 'SUBMISSION',
            manifest: { documents: ['doc_chk_qa_address_001', 'doc_chk_qa_income_001'] },
            manifestSha256: 'b'.repeat(64),
            builtBy: 'usr_loanops_01',
            builtAt: new Date().toISOString(),
            frozenAt: new Date().toISOString(),
          },
          case: lenderCase(state),
        }),
      });
    });

    // The first submission answers 401 STEP_UP_REQUIRED; after the TOTP step-up the client retries once
    const submissions: { ifMatch?: string; body: Record<string, unknown> }[] = [];
    await page.route(`**/v1/lender-cases/${CASE_ID}/submission`, async (route) => {
      submissions.push({
        ifMatch: route.request().headers()['if-match'],
        body: JSON.parse(route.request().postData() || '{}'),
      });
      if (submissions.length === 1) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: apiErrorBody('STEP_UP_REQUIRED', 401, 'This action needs a fresh step-up authentication.'),
        });
        return;
      }
      Object.assign(state, {
        status: 'SUBMITTED',
        lockVersion: 3,
        submittedAt: new Date().toISOString(),
        lenderReference: 'LND-QA-REF-001',
      });
      await route.fulfill({
        status: 200,
        headers: { ETag: '"3"' },
        contentType: 'application/json',
        body: JSON.stringify(lenderCase(state)),
      });
    });

    // 1-2. Open APP-QA-001 and review completeness
    await secondFactorOn(page);
    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await allowStepUp(page);
    await casePage.showBanner(
      'Application Review',
      'Checking APP-QA-001 is ready and its checklist complete',
    );
    await expect(page.getByTestId('application.header')).toContainText('APP-QA_001');
    await expect(page.getByText('Ready for submission').first()).toBeVisible();
    await casePage.openStage('documents');
    await expect(casePage.checklistCard).toContainText('Every required document is accepted or not needed.');

    // 3. The lender case carries the configured lender
    await casePage.openStage('ready');
    await expect(casePage.panel).toContainText(LENDER_NAME);
    await expect(casePage.statusChip('DRAFT')).toBeVisible();

    // A draft has no locked documents yet, so the row menu offers Build Package and no Download package.
    await casePage.click(casePage.moreActionsBtn, 600);
    await expect(casePage.buildPackageMenuItem).toBeVisible();
    await expect(casePage.downloadPackageMenuItem).toBeHidden();
    await page.keyboard.press('Escape');

    // 4a. Build and freeze the submission package (If-Match carries the case lock version)
    await casePage.showBanner('Package Lender Case', 'Building the frozen submission package');
    await casePage.buildPackage();
    await expect(casePage.panel).toContainText('Documents bundled and locked.');
    await expect(casePage.statusChip('PACKAGE_READY')).toBeVisible();
    expect(packageIfMatch).toEqual(['"1"']);

    // 4b. Submit: the API demands step-up, the dialog collects the TOTP code, and the request is retried once
    await casePage.showBanner('Submit to Lender', 'lender_case.submit needs a fresh AAL2 step-up');
    await casePage.openSubmitDialog();
    // A portal submission saves the full package on confirm, and the dialog says so.
    await expect(casePage.packageNote).toContainText('The full package downloads when you confirm');
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await casePage.confirmSubmission('LND-QA-REF-001');
    await expect(authPage.stepUpDialog).toBeVisible();
    await authPage.completeStepUp();
    await expect(authPage.stepUpDialog).toBeHidden();
    await expect(casePage.panel).toContainText('Banking partner case successfully submitted.');
    await expect(casePage.panel).toContainText('was downloaded');
    await expectFullPackage(await download);
    expect(packRequests).toHaveLength(1);
    await expect(casePage.statusChip('SUBMITTED')).toBeVisible();
    await expect(casePage.panel).toContainText('LND-QA-REF-001');
    expect(submissions).toHaveLength(2);
    expect(submissions.map((s) => s.ifMatch)).toEqual(['"2"', '"2"']);
    expect(submissions[1].body).toMatchObject({ channel: 'PORTAL', lenderReference: 'LND-QA-REF-001' });
    await casePage.pause(2000);
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-04B..04D: what the Submit dialog does with the full package, by channel
  // =========================================================================
  const submitsOk = async (page: Page, state: CaseState, reference: string) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route(`**/v1/lender-cases/${CASE_ID}/submission`, async (route) => {
      bodies.push(JSON.parse(route.request().postData() || '{}'));
      Object.assign(state, {
        status: 'SUBMITTED',
        lockVersion: 3,
        submittedAt: new Date().toISOString(),
        lenderReference: reference,
      });
      await route.fulfill({
        status: 200,
        headers: { ETag: '"3"' },
        contentType: 'application/json',
        body: JSON.stringify(lenderCase(state)),
      });
    });
    return bodies;
  };

  test('TC-LO-04B: a direct API submission shows no package note and downloads nothing', async ({ page }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'PACKAGE_READY',
      lockVersion: 2,
      submittedAt: null,
      lenderReference: null,
    };
    await mockApplicationWorkspace(page, state);
    const packRequests = await mockPack(page);
    const bodies = await submitsOk(page, state, 'LND-QA-REF-003');

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.openSubmitDialog();
    await expect(casePage.packageNote).toBeVisible();
    await casePage.chooseChannel('Direct Banking partner API');
    await expect(casePage.packageNote).toBeHidden();
    await casePage.confirmSubmission('LND-QA-REF-003');

    await expect(casePage.panel).toContainText('Banking partner case successfully submitted.');
    await expect(casePage.panel).not.toContainText('was downloaded');
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ channel: 'API', lenderReference: 'LND-QA-REF-003' });
    expect(packRequests).toHaveLength(0);
    await authPage.logout();
  });

  test('TC-LO-04E: the Submit dialog fills the reference with the application number and sends it as it stands', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'PACKAGE_READY',
      lockVersion: 2,
      submittedAt: null,
      lenderReference: null,
    };
    await mockApplicationWorkspace(page, state);
    await mockPack(page);
    const bodies = await submitsOk(page, state, 'APP-QA_001');

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.openSubmitDialog();
    await expect(casePage.lenderReferenceInput).toHaveValue('APP-QA_001');
    // Left alone, the filled number is what the case is submitted with; the package download follows as for any file channel.
    const downloading = page.waitForEvent('download', { timeout: 60_000 });
    await casePage.confirmSubmissionAsFilled();
    await downloading;
    await expect(casePage.panel).toContainText('Banking partner case successfully submitted.');
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ channel: 'PORTAL', lenderReference: 'APP-QA_001' });
    await authPage.logout();
  });

  /** Loan operations as an owner may be: the same person, with the permission to reveal identity details on the bank form. */
  const loanOpsWhoMayReveal = {
    ...PERSONAS.loanOps!,
    permissions: [...PERSONAS.loanOps!.permissions, 'customer.reveal_sensitive'],
  };

  /** Answers the identity read for the case, and records what it was asked. */
  const answersFormIdentity = async (page: Page, status = 200) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route(`**/v1/lender-cases/${CASE_ID}/form-identity`, async (route) => {
      bodies.push(JSON.parse(route.request().postData() || '{}'));
      if (status !== 200) {
        await route.fulfill({
          status,
          contentType: 'application/json',
          body: apiErrorBody(
            'FORBIDDEN',
            status,
            'Filling the form with identity details is unavailable: the project has no second factor.',
          ),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
        contentType: 'application/json',
        body: JSON.stringify({
          lenderCaseId: CASE_ID,
          people: [],
          revealedAt: new Date().toISOString(),
        }),
      });
    });
    return bodies;
  };

  test('TC-LO-04F: a person who may reveal identity details is offered them on the form, with a reason, and the read is made once', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'PACKAGE_READY',
      lockVersion: 2,
      submittedAt: null,
      lenderReference: null,
    };
    await mockApplicationWorkspace(page, state);
    await mockPack(page);
    await submitsOk(page, state, 'APP-QA_001');
    const identityReads = await answersFormIdentity(page);

    await authPage.loginAs(loanOpsWhoMayReveal, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.openSubmitDialog();
    await expect(casePage.identityCheckbox).toBeChecked();
    await expect(casePage.identityReasonInput).toHaveValue('Submission to the banking partner');
    await casePage.identityReasonInput.fill('Branch docket for the banking partner');
    const downloading = page.waitForEvent('download', { timeout: 60_000 });
    await casePage.confirmSubmissionAsFilled();
    await downloading;
    await expect(casePage.panel).toContainText('Banking partner case successfully submitted.');
    expect(identityReads).toEqual([{ reason: 'Branch docket for the banking partner' }]);
    await authPage.logout();
  });

  test('TC-LO-04G: with the choice cleared, or without the permission, the identity read is never made', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'PACKAGE_READY',
      lockVersion: 2,
      submittedAt: null,
      lenderReference: null,
    };
    await mockApplicationWorkspace(page, state);
    await mockPack(page);
    await submitsOk(page, state, 'APP-QA_001');
    const identityReads = await answersFormIdentity(page);

    // Without the permission the dialog does not offer it at all.
    await authPage.loginAs(PERSONAS.loanOps!, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.openSubmitDialog();
    await expect(casePage.identityCheckbox).toHaveCount(0);
    await expect(casePage.identityReasonInput).toHaveCount(0);
    await authPage.logout();

    // With it, clearing the choice sends nothing.
    await authPage.loginAs(loanOpsWhoMayReveal, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.openSubmitDialog();
    await casePage.identityCheckbox.uncheck();
    await expect(casePage.identityReasonInput).toHaveCount(0);
    const downloading = page.waitForEvent('download', { timeout: 60_000 });
    await casePage.confirmSubmissionAsFilled();
    await downloading;
    await expect(casePage.panel).toContainText('Banking partner case successfully submitted.');
    expect(identityReads).toEqual([]);
    await authPage.logout();
  });

  test('TC-LO-04H: when the API refuses the identity details the package still downloads and the message says the form is masked', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'PACKAGE_READY',
      lockVersion: 2,
      submittedAt: null,
      lenderReference: null,
    };
    await mockApplicationWorkspace(page, state);
    await mockPack(page);
    await submitsOk(page, state, 'APP-QA_001');
    const identityReads = await answersFormIdentity(page, 403);

    await authPage.loginAs(loanOpsWhoMayReveal, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.openSubmitDialog();
    const downloading = page.waitForEvent('download', { timeout: 60_000 });
    await casePage.confirmSubmissionAsFilled();
    await expectFullPackage(await downloading);
    await expect(casePage.panel).toContainText('Banking partner case successfully submitted.');
    await expect(casePage.panel).toContainText('could not be filled in');
    await expect(casePage.panel).toContainText('no second factor');
    expect(identityReads).toHaveLength(1);
    await authPage.logout();
  });

  test('TC-LO-04C: Download package in the row menu saves the full package of a submitted case', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'SUBMITTED',
      lockVersion: 3,
      submittedAt: new Date().toISOString(),
      lenderReference: 'LND-QA-REF-001',
    };
    await mockApplicationWorkspace(page, state);
    const packRequests = await mockPack(page);

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await expect(casePage.statusChip('SUBMITTED')).toBeVisible();
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await casePage.downloadPackageFromMenu();
    await expectFullPackage(await download);
    await expect(casePage.panel).toContainText('The full package (');
    await expect(casePage.panel).toContainText('was downloaded.');
    expect(packRequests).toHaveLength(1);
    await authPage.logout();
  });

  test('TC-LO-04I: a completed file offers the full package from its banner, beside the application download', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'DISBURSED',
      lockVersion: 6,
      submittedAt: new Date().toISOString(),
      lenderReference: 'LND-QA-REF-001',
    };
    await mockApplicationWorkspace(page, state);
    const packRequests = await mockPack(page);
    // Registered after the workspace, so this answer wins: the same file, paid out.
    await page.route(`**/v1/applications/${APP_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: { ETag: '"9"' },
        contentType: 'application/json',
        body: JSON.stringify({
          id: APP_ID,
          customerId: 'cus_qa_001',
          branchId: 'MUM01',
          productCategory: 'PERSONAL_LOAN',
          productVersionId: 'pv_qa_001',
          requestedAmount: '300000.00',
          currency: 'INR',
          tenureMonths: 36,
          purposeCode: 'PERSONAL_NEEDS',
          applicantType: 'SALARIED',
          status: 'DISBURSED',
          onHold: false,
          holdReason: null,
          holdUntil: null,
          salesOwnerId: 'usr_rm_01',
          opsOwnerId: 'usr_loanops_01',
          opsQueueId: null,
          version: 9,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
      });
    });

    await authPage.loginAs(PERSONAS.loanOps!, `/applications/${APP_ID}`);
    await casePage.openStage('disbursed');
    const button = page.getByTestId('application.download-package');
    await expect(button).toBeVisible();
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await button.click();
    await expectFullPackage(await download);
    await expect(page.getByText('was downloaded.')).toBeVisible();
    expect(packRequests).toHaveLength(1);
    await authPage.logout();
  });

  test('TC-LO-04D: when the package cannot be downloaded the submission still stands and the panel says so', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'PACKAGE_READY',
      lockVersion: 2,
      submittedAt: null,
      lenderReference: null,
    };
    await mockApplicationWorkspace(page, state);
    const packRequests = await mockPack(page, true);
    const bodies = await submitsOk(page, state, 'LND-QA-REF-004');

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.openSubmission('LND-QA-REF-004');

    await expect(casePage.panel).toContainText('Banking partner case successfully submitted.');
    await expect(
      casePage.panel.getByRole('alert').filter({ hasText: 'could not be downloaded' }),
    ).toContainText('Download package in the row menu');
    await expect(casePage.statusChip('SUBMITTED')).toBeVisible();
    expect(bodies).toHaveLength(1);
    expect(packRequests).toHaveLength(1);
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-05: incomplete case cannot be packaged (QA plan Module 08 negative test "Incomplete case submission")
  // =========================================================================
  test('TC-LO-05: package build refused while a mandatory document is outstanding', async ({ page }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = { status: 'DRAFT', lockVersion: 1, submittedAt: null, lenderReference: null };
    await mockApplicationWorkspace(page, state, false);

    await page.route(`**/v1/lender-cases/${CASE_ID}/package`, async (route) => {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        // The shape the API sends (lender-cases/service.ts): one DOCUMENT_OUTSTANDING detail per open mandatory item.
        body: JSON.stringify({
          error: {
            code: 'COMPLETENESS_FAILED',
            message: 'Mandatory document INCOME_PROOF is not accepted.',
            httpStatus: 422,
            correlationId: 'corr_e2e_mock',
            retryable: false,
            details: [
              {
                field: 'checklist',
                issue: 'DOCUMENT_OUTSTANDING',
                meta: {
                  checklistItemId: 'chk_qa_income_001',
                  documentTypeCode: 'INCOME_PROOF',
                  status: 'PENDING',
                },
              },
            ],
          },
        }),
      });
    });

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.showBanner('Incomplete Case', 'One mandatory document is still outstanding');
    await casePage.openStage('documents');
    await expect(casePage.checklistCard).toContainText('1 of 2 required documents still to be accepted.');

    await casePage.openStage('ready');
    await casePage.buildPackage();
    await expect(casePage.panel.getByRole('alert')).toContainText(
      'Mandatory document INCOME_PROOF is not accepted. Still open: Income proof (waiting for the customer).',
    );
    await expect(casePage.statusChip('DRAFT')).toBeVisible();
    await expect(casePage.submitBtn).toBeEnabled();
    await casePage.pause(2000);
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-06: lender submission without step-up is not sent (Notion Roles §5: 401 STEP_UP_REQUIRED for aal1)
  // =========================================================================
  test('TC-LO-06: lender case submission is blocked when step-up is not completed', async ({ page }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'PACKAGE_READY',
      lockVersion: 2,
      submittedAt: null,
      lenderReference: null,
    };
    await mockApplicationWorkspace(page, state);

    let submissions = 0;
    await page.route(`**/v1/lender-cases/${CASE_ID}/submission`, async (route) => {
      submissions += 1;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: apiErrorBody('STEP_UP_REQUIRED', 401, 'This action needs a fresh step-up authentication.'),
      });
    });

    await secondFactorOn(page);
    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await allowStepUp(page);
    await casePage.showBanner('Step-Up Gate', 'Submitting without a fresh TOTP code');
    await casePage.openStage('ready');
    await casePage.openSubmission('LND-QA-REF-002');
    await expect(authPage.stepUpDialog).toBeVisible();

    // A malformed code is refused by the dialog itself
    await authPage.type(authPage.stepUpCodeInput, '12');
    await authPage.click(authPage.stepUpSubmitBtn, 800);
    await expect(authPage.stepUpDialog).toContainText('Enter the 6-digit code from your authenticator app.');

    // Cancelling leaves the case unsubmitted and the request is not retried
    await authPage.click(authPage.stepUpCancelBtn, 1200);
    await expect(authPage.stepUpDialog).toBeHidden();
    await casePage.click(casePage.submitDialog.getByRole('button', { name: 'Cancel' }), 800);
    await expect(casePage.submitDialog).toBeHidden();
    await expect(casePage.panel.getByRole('alert')).toContainText(
      'This action needs a fresh step-up authentication.',
    );
    await expect(casePage.statusChip('PACKAGE_READY')).toBeVisible();
    expect(submissions).toBe(1);
    await casePage.pause(2000);
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-07: record a lender query asking for an additional income document (QA plan Module 08 step 5)
  // =========================================================================
  test('TC-LO-07: lender query is recorded against the submitted case', async ({ page }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'SUBMITTED',
      lockVersion: 3,
      submittedAt: new Date().toISOString(),
      lenderReference: 'LND-QA-REF-001',
    };
    await mockApplicationWorkspace(page, state);

    const queryRequests: { ifMatch?: string; body: Record<string, unknown> }[] = [];
    await page.route(`**/v1/lender-cases/${CASE_ID}/queries`, async (route) => {
      queryRequests.push({
        ifMatch: route.request().headers()['if-match'],
        body: JSON.parse(route.request().postData() || '{}'),
      });
      Object.assign(state, { status: 'QUERY_RAISED', lockVersion: 4 });
      await route.fulfill({
        status: 201,
        headers: { ETag: '"4"' },
        contentType: 'application/json',
        body: JSON.stringify({
          query: {
            id: QUERY_ID,
            tenantId: 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
            lenderCaseId: CASE_ID,
            text: queryRequests[0].body.text,
            requestedItems: [],
            lenderDueDate: null,
            taskId: null,
            responseManifestId: null,
            respondedAt: null,
            createdAt: new Date().toISOString(),
            createdBy: 'usr_loanops_01',
          },
          case: lenderCase(state),
        }),
      });
    });

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.showBanner('Lender Query', 'Lender asks for an additional income document');
    await casePage.openStage('ready');
    await expect(casePage.statusChip('SUBMITTED')).toBeVisible();
    await casePage.raiseQuery('Please share an additional synthetic income proof (QA).');
    await expect(casePage.panel).toContainText('Query recorded successfully.');
    await expect(casePage.statusChip('QUERY_RAISED')).toBeVisible();
    expect(queryRequests).toHaveLength(1);
    expect(queryRequests[0].ifMatch).toBe('"3"');
    expect(queryRequests[0].body).toMatchObject({
      text: 'Please share an additional synthetic income proof (QA).',
    });
    await casePage.pause(2000);
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-08: respond to the lender query (QA plan Module 08 step 6; API-LCS-007 POST /v1/lender-queries/{queryId}/responses)
  // The panel lists the case's queries (GET /v1/lender-cases/{id}/queries) and answers the oldest open one, so the response goes to
  // the query ID. (This was a known bug, marked test.fail, until the panel learned the query ID.)
  // =========================================================================
  test('TC-LO-08: lender query response is recorded against the query', async ({ page }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'SUBMITTED',
      lockVersion: 3,
      submittedAt: new Date().toISOString(),
      lenderReference: 'LND-QA-REF-001',
    };
    await mockApplicationWorkspace(page, state);

    const raisedQuery = {
      id: QUERY_ID,
      tenantId: 'ten_01M595WCNH6H3ZMCVS70XH9GAN',
      lenderCaseId: CASE_ID,
      text: 'Please share an additional synthetic income proof (QA).',
      requestedItems: [],
      lenderDueDate: null,
      taskId: null,
      responseManifestId: null,
      respondedAt: null,
      createdAt: new Date().toISOString(),
      createdBy: 'usr_loanops_01',
      responseText: null,
      responseDocumentReferences: [],
    };
    await page.route(`**/v1/lender-cases/${CASE_ID}/queries`, async (route) => {
      // GET: the response dialog looks up the oldest unanswered query.
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [raisedQuery], meta: { nextCursor: null, limit: 50 } }),
        });
        return;
      }
      Object.assign(state, { status: 'QUERY_RAISED', lockVersion: 4 });
      await route.fulfill({
        status: 201,
        headers: { ETag: '"4"' },
        contentType: 'application/json',
        body: JSON.stringify({ query: raisedQuery, case: lenderCase(state) }),
      });
    });

    const responseUrls: string[] = [];
    await page.route('**/v1/lender-queries/*/responses', async (route) => {
      responseUrls.push(new URL(route.request().url()).pathname);
      Object.assign(state, { status: 'QUERY_RESPONDED', lockVersion: 5 });
      await route.fulfill({
        status: 200,
        headers: { ETag: '"5"' },
        contentType: 'application/json',
        body: JSON.stringify({
          query: { id: QUERY_ID, lenderCaseId: CASE_ID, respondedAt: new Date().toISOString() },
          case: lenderCase(state),
        }),
      });
    });

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.raiseQuery('Please share an additional synthetic income proof (QA).');
    await expect(casePage.statusChip('QUERY_RAISED')).toBeVisible();

    await casePage.showBanner('Query Response', 'Answering the lender query');
    await casePage.respondToQuery('Additional synthetic income proof uploaded to the checklist (QA).');
    await expect(casePage.panel).toContainText('Query response recorded.');
    expect(responseUrls).toEqual([`/v1/lender-queries/${QUERY_ID}/responses`]);
    await authPage.logout();
  });
  // =========================================================================
  // TC-LO-08B: the Update Status dialog's dropdowns are named, so a screen reader announces what each one is for
  // =========================================================================
  test('TC-LO-08B: the Update Status dialog names its Target Status and Decline Reason Code dropdowns', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const casePage = new LenderCasePage(page);
    const state: CaseState = {
      status: 'SUBMITTED',
      lockVersion: 3,
      submittedAt: new Date().toISOString(),
      lenderReference: 'LND-QA-REF-001',
    };
    await mockApplicationWorkspace(page, state);

    await authPage.loginAs(PERSONAS.loanOps, `/applications/${APP_ID}`);
    await casePage.openStage('ready');
    await casePage.click(casePage.updateStatusBtn, 1200);
    await expect(casePage.statusDialog).toBeVisible();
    await expect(casePage.targetStatusSelect).toBeVisible();
    // The decline reason appears only for a rejection.
    await expect(casePage.declineReasonSelect).toBeHidden();
    await casePage.click(casePage.targetStatusSelect, 600);
    await casePage.click(page.getByRole('option', { name: 'Rejected' }), 600);
    await expect(casePage.declineReasonSelect).toBeVisible();
    await casePage.click(casePage.statusDialog.getByRole('button', { name: 'Cancel' }), 800);
    await expect(casePage.statusDialog).toBeHidden();
    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-09 (P4-10 / TASK-144): post-sanction tracking — the conditions, documents, mandate and agreement that
  // stand between a sanction letter and the money. The case dies here when nobody chases them, so the journey
  // covers an overdue item being visible, a condition being closed, a document being tracked, and the mandate
  // being recorded.
  // =========================================================================
  test('TC-LO-09B: a refused payout cancellation says why inside the dialog', async ({ page }) => {
    const authPage = new AuthPage(page);
    const answersJson = (body: unknown, status = 200) => ({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
    await page.route('**/v1/lender-cases/lcs_case_001/sanctions', (route) =>
      route.fulfill(
        answersJson({
          data: [
            {
              id: 'snc_001',
              lenderCaseId: 'lcs_case_001',
              version: 1,
              amount: 400000,
              tenureMonths: 36,
              rateValue: 12.5,
              rateType: 'FIXED',
              status: 'ACTIVE',
              conditions: [],
              sanctionDate: '2026-12-01',
              validUntil: '2027-03-01',
              createdAt: new Date().toISOString(),
            },
          ],
        }),
      ),
    );
    await page.route('**/v1/sanctions/snc_001/tranches', (route) =>
      route.fulfill(
        answersJson({
          data: [
            {
              id: 'trn_001',
              sanctionId: 'snc_001',
              trancheNo: 1,
              amount: 400000,
              currency: 'INR',
              disbursedOn: '2026-12-16',
              status: 'RECORDED',
              recordedBy: 'usr_rm_01',
              lockVersion: 0,
              createdAt: new Date().toISOString(),
            },
          ],
        }),
      ),
    );
    await page.route('**/v1/sanctions/snc_001/post-sanction', (route) =>
      route.fulfill(
        answersJson({
          state: {
            sanctionId: 'snc_001',
            mandateStatus: 'NOT_STARTED',
            mandateReference: null,
            esignStatus: 'NOT_STARTED',
            esignCompletedAt: null,
            lockVersion: 0,
          },
          offer: null,
          conditions: [],
          items: [],
        }),
      ),
    );
    const sent: unknown[] = [];
    await page.route('**/v1/tranches/trn_001/void', async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill(
        answersJson(
          {
            error: {
              code: 'EXCEEDS_SANCTION',
              message: 'Payout amount (500000) exceeds remaining approval limit (400000.00)',
              httpStatus: 422,
              correlationId: 'e2e',
              details: [],
              retryable: false,
            },
          },
          422,
        ),
      );
    });

    await authPage.loginAs(PERSONAS.loanOps!, '/sanctions/lcs_case_001');
    await page.getByTestId('void-tranche-btn-trn_001').click();
    const dialog = page.getByRole('dialog', { name: 'Cancel Loan Payout #1' });
    await page.getByTestId('void-reason-input').fill('Wrong payout date was entered');
    await page.getByTestId('create-replacement-checkbox').click();

    // A ticked replacement with no amount sends nothing: it would cancel the payout and record nothing in its place.
    const amount = dialog.getByRole('spinbutton', { name: 'Replacement Amount (₹)' });
    await amount.fill('');
    await page.getByTestId('confirm-void-btn').click();
    await expect(dialog).toContainText('Enter the replacement amount and payout date');
    expect(sent).toHaveLength(0);

    await amount.fill('500000');
    await page.getByTestId('confirm-void-btn').click();
    await expect(dialog).toContainText('exceeds remaining approval limit');
    await expect(dialog).toBeVisible();
    expect(sent).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Dismiss' }).click();
    await authPage.logout();
  });

  test('TC-LO-09: Loan Operations tracks post-sanction conditions, documents and the eNACH mandate', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const sanctionPage = new SanctionPage(page);

    const sanction = {
      id: 'snc_001',
      lenderCaseId: 'lcs_case_001',
      version: 1,
      amount: 2500000,
      tenureMonths: 180,
      rateValue: 9.25,
      rateType: 'FLOATING',
      status: 'ACTIVE',
      conditions: ['PDC cheques within 15 days'],
      sanctionDate: '2026-11-20',
      validUntil: '2027-01-20',
      createdAt: new Date().toISOString(),
    };

    // The server decides what is overdue, on calendar days. The screen only renders the flag, so the journey
    // asserts the flag's effect rather than computing a date in the browser.
    const state = {
      sanctionId: 'snc_001',
      mandateStatus: 'NOT_STARTED',
      mandateReference: null,
      esignStatus: 'NOT_STARTED',
      esignCompletedAt: null,
      lockVersion: 0,
    };
    const conditions = [
      {
        id: 'scnd_001',
        sanctionId: 'snc_001',
        text: 'Original property papers',
        status: 'OPEN',
        ownerUserId: null,
        dueDate: '2026-11-25',
        overdue: true,
        metAt: null,
        metBy: null,
        source: 'LETTER',
        lockVersion: 0,
      },
    ];
    const items: Array<Record<string, unknown>> = [];

    await page.route('**/v1/lender-cases/lcs_case_001/sanctions', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [sanction] }),
      });
    });
    await page.route('**/v1/sanctions/snc_001/tranches', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.route('**/v1/sanctions/snc_001/post-sanction', async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = JSON.parse(route.request().postData() || '{}');
        Object.assign(state, {
          mandateStatus: body.mandateStatus ?? state.mandateStatus,
          esignStatus: body.esignStatus ?? state.esignStatus,
          lockVersion: state.lockVersion + 1,
        });
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state, offer: null, conditions, items }),
      });
    });

    await page.route('**/v1/sanctions/snc_001/conditions', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}');
      const created = {
        id: `scnd_00${conditions.length + 1}`,
        sanctionId: 'snc_001',
        text: body.text,
        status: 'OPEN',
        ownerUserId: null,
        dueDate: body.dueDate ?? null,
        overdue: false,
        metAt: null,
        metBy: null,
        source: 'MANUAL',
        lockVersion: 0,
      };
      conditions.push(created);
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
    });

    await page.route('**/v1/conditions/*', async (route) => {
      const id = route.request().url().split('/').pop()!;
      const body = JSON.parse(route.request().postData() || '{}');
      const row = conditions.find((c) => c.id === id)!;
      // If-Match carries the version the row was read at: the screen must send it, not invent one.
      expect(route.request().headers()['if-match']).toBe(`"${row.lockVersion}"`);
      Object.assign(row, {
        status: body.status ?? row.status,
        overdue: false,
        metAt: new Date().toISOString(),
        lockVersion: row.lockVersion + 1,
      });
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(row) });
    });

    await page.route('**/v1/sanctions/snc_001/pdd-items', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}');
      const created = {
        id: `opdd_00${items.length + 1}`,
        sanctionId: 'snc_001',
        kind: body.kind,
        description: body.description,
        status: 'PENDING',
        dueDate: body.dueDate ?? null,
        overdue: false,
        documentId: null,
        receivedAt: null,
        receivedBy: null,
        lockVersion: 0,
      };
      items.push(created);
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
    });

    await authPage.loginAs(PERSONAS.loanOps, '/sanctions/lcs_case_001');
    await sanctionPage.showBanner(
      'Post-Sanction Tracking',
      'A sanction letter is not money: conditions, documents, mandate and agreement still have to land',
    );

    // 1. The section is there, and the overdue item is already shouting.
    const panel = page.locator('[data-testid="sanctions.post-sanction"]');
    await expect(panel).toBeVisible();
    await expect(page.locator('[data-testid="sanctions.post-overdue-count"]')).toContainText('1 overdue');
    await expect(page.getByText('Due 2026-11-25 — overdue')).toBeVisible();
    await sanctionPage.pause(1200);

    // 2. Track a new condition with a due date.
    await sanctionPage.showBanner('Track a Condition', 'PDC cheques within 15 days, due 20 December');
    await page
      .locator('[data-testid="sanctions.post-condition-text"] input')
      .fill('PDC cheques within 15 days');
    await page.locator('[data-testid="sanctions.post-condition-due"] input').fill('2026-12-20');
    await page.locator('[data-testid="sanctions.post-condition-add"]').click();
    // Scoped to the post-sanction panel on purpose: the sanction's legacy free-text `conditions` (seeded above)
    // renders the same words as a Chip in SanctionsPanel, so a page-wide match finds two. The point of the step is
    // that the untracked free-text condition now exists as a tracked item with a due date, inside this panel.
    await expect(panel.getByText('PDC cheques within 15 days')).toBeVisible();
    await sanctionPage.pause(1200);

    // 3. Close the overdue one. The screen sends the version it read, and the row stops being overdue.
    await sanctionPage.showBanner('Condition Met', 'Original property papers received and recorded');
    await page.locator('[data-testid="sanctions.post-condition-met"]').first().click();
    await expect(page.locator('[data-testid="sanctions.post-overdue-count"]')).toHaveCount(0);
    await sanctionPage.pause(1200);

    // 4. Track a document the bank wants before it releases funds.
    await sanctionPage.showBanner('Track an OTC Document', 'Registered sale deed, due before disbursal');
    await page.locator('[data-testid="sanctions.post-item-text"] input').fill('Registered sale deed');
    await page.locator('[data-testid="sanctions.post-item-due"] input').fill('2026-12-22');
    await page.locator('[data-testid="sanctions.post-item-add"]').click();
    await expect(page.getByText('OTC — Registered sale deed')).toBeVisible();
    await sanctionPage.pause(1200);

    // 5. Record the eNACH mandate.
    await sanctionPage.showBanner('eNACH Mandate', 'Auto-debit mandate registered with the bank');
    await page.locator('[data-testid="sanctions.post-mandate-status"] [role="combobox"]').click();
    await page.getByRole('option', { name: 'registered' }).click();
    await expect(page.locator('[data-testid="sanctions.post-mandate-status"]')).toContainText('registered');
    await sanctionPage.pause(1500);

    await authPage.logout();
  });

  // =========================================================================
  // TC-LO-10: Lender fee tracking — record, chase, settle (P4-09, MOD-LNC)
  // The DSA records what the LENDER collected and never takes a payment itself
  // (RBI Digital Lending Directions), so this journey has no payment step and
  // there is no control on the card that could add one.
  // =========================================================================
  test('TC-LO-10: Lender fee tracking — record, chase and settle a lender fee', async ({ page }) => {
    const authPage = new AuthPage(page);
    const CASE_ID = 'lcs_fee_001';

    // The shape the API returns, written out so this journey adds no `any` of its own.
    type MockFee = {
      id: string;
      lenderCaseId: string;
      feeType: string;
      amount: { amount: string; currency: string };
      mode: string | null;
      receiptRef: string | null;
      paidOn: string | null;
      status: string;
      notes: string | null;
      recordedOn: string;
      overdue: boolean;
      lockVersion: number;
    };

    // One fee already past the three-day window, so the chase badge has something to count.
    const fees: MockFee[] = [
      {
        id: 'lfee_old_001',
        lenderCaseId: CASE_ID,
        feeType: 'IMD',
        amount: { amount: '2500.00', currency: 'INR' },
        mode: null,
        receiptRef: null,
        paidOn: null,
        status: 'EXPECTED',
        notes: null,
        recordedOn: '2026-11-20',
        overdue: true,
        lockVersion: 0,
      },
    ];

    // A quiet default for everything else this page pulls in — the banking card (P4-15), the application, lender
    // and user name lookups. An unmocked call reaches the real API, answers 401, and the shared client signs the
    // session out, which lands the journey back on /login with the card still showing its loading state. Playwright
    // matches routes last-registered-first, so this goes in before the specific ones and only catches the rest.
    await page.route('**/v1/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.route(`**/v1/lender-cases/${CASE_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { ETag: '"0"' },
        body: JSON.stringify({
          id: CASE_ID,
          applicationId: 'app_fee_001',
          lenderId: 'lnd_fee_001',
          attemptNo: 1,
          status: 'SUBMITTED',
          submissionChannel: 'PORTAL',
          lenderReference: 'HDFC-APP-77120',
          statusSource: 'MANUAL',
          packageId: null,
          submittedAt: '2026-11-18T06:00:00.000Z',
          createdAt: '2026-11-18T05:00:00.000Z',
          lastStatusAt: '2026-11-18T06:00:00.000Z',
          lockVersion: 0,
        }),
      });
    });

    // The detail page also loads these three; empty answers keep the overview quiet.
    for (const sub of ['queries', 'history', 'package']) {
      await page.route(`**/v1/lender-cases/${CASE_ID}/${sub}`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [] }),
        });
      });
    }

    // One handler for the fee collection and the single-fee path, branching on method.
    await page.route(`**/v1/lender-cases/${CASE_ID}/fees**`, async (route) => {
      const req = route.request();
      const method = req.method();
      const url = req.url();

      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: fees }),
        });
        return;
      }

      if (method === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        const created = {
          id: 'lfee_new_002',
          lenderCaseId: CASE_ID,
          feeType: body.feeType,
          amount: body.amount,
          mode: body.mode ?? null,
          receiptRef: body.receiptRef ?? null,
          paidOn: null,
          status: 'EXPECTED',
          notes: null,
          recordedOn: '2026-12-02',
          overdue: false,
          lockVersion: 0,
        };
        fees.push(created);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          headers: { ETag: '"0"' },
          body: JSON.stringify(created),
        });
        return;
      }

      if (method === 'PATCH') {
        const body = JSON.parse(req.postData() || '{}');
        const feeId = url.split('/fees/')[1]!.split('?')[0]!;
        const target = fees.find((f) => f.id === feeId)!;
        Object.assign(target, body, {
          status: body.status ?? target.status,
          paidOn: body.paidOn ?? null,
          overdue: false,
          lockVersion: target.lockVersion + 1,
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { ETag: `"${target.lockVersion}"` },
          body: JSON.stringify(target),
        });
        return;
      }

      await route.fallback();
    });

    // routeAllowed('/lender-cases/...') needs lender_case.read (shell/access.ts), and the shared loanOps fixture
    // carries only application.read and lender_case.submit — a broad parent does not authorise a lender case read
    // (TASK-412). The real ROLE-LOAN-OPS does hold it, so the permission is added here rather than by editing the
    // shared persona, which other journeys assert against.
    const loanOps = PERSONAS.loanOps!;
    const feeOps = { ...loanOps, permissions: [...loanOps.permissions, 'lender_case.read'] };

    await authPage.loginAs(feeOps, `/lender-cases/${CASE_ID}`);

    // The case page itself first: if authentication or the route gate fails, this says so instead of the card's
    // absence being blamed on the card.
    await expect(page.locator('[data-testid="lender-case.tab.overview"]')).toBeVisible();

    // Step 1: the card is on the case, and the unpaid fee is counted as something to chase.
    const card = page.locator('[data-testid="lenderCaseFees.card"]');
    await expect(card).toBeVisible();
    await expect(page.locator('[data-testid="lenderCaseFees.overdue-badge"]')).toContainText('1 to chase');
    await expect(page.locator('[data-testid="lenderCaseFees.row.lfee_old_001"]')).toContainText('2,500.00');
    await expect(page.locator('[data-testid="lenderCaseFees.row.lfee_old_001"]')).toContainText(
      'Unpaid since',
    );

    // Step 2: record a new fee the lender has asked for. A new fee is always EXPECTED.
    await page.locator('[data-testid="lenderCaseFees.new-amount"]').fill('1500');
    await page.locator('[data-testid="lenderCaseFees.new-receipt"]').fill('HDFC/LOGIN/2026/4410');
    await page.locator('[data-testid="lenderCaseFees.add"]').click();

    const newRow = page.locator('[data-testid="lenderCaseFees.row.lfee_new_002"]');
    await expect(newRow).toBeVisible();
    await expect(page.locator('[data-testid="lenderCaseFees.status.lfee_new_002"]')).toContainText(
      'Expected',
    );

    // Step 3: settle it. The day the money moved is typed, never assumed — the Save button stays disabled until it is.
    await page.locator('[data-testid="lenderCaseFees.mark-paid.lfee_new_002"]').click();
    const save = page.locator('[data-testid="lenderCaseFees.settle-save"]');
    await expect(save).toBeDisabled();
    await page.locator('[data-testid="lenderCaseFees.settle-date"]').fill('2026-12-01');
    await save.click();

    await expect(page.locator('[data-testid="lenderCaseFees.status.lfee_new_002"]')).toContainText('Paid');
    await expect(newRow).toContainText('Paid 2026-12-01');

    // The old fee is still outstanding, so the case still has one fee to chase.
    await expect(page.locator('[data-testid="lenderCaseFees.overdue-badge"]')).toContainText('1 to chase');

    await authPage.logout();
  });
});
