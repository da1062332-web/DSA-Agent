import { test, expect } from '@playwright/test';
import { PERSONAS } from './helpers/mock-session';
import { AuthPage, PayoutPage, CommissionPage } from './pages';

test.describe('Persona 13: Finance & Payout Management (ROLE-FINANCE-EXEC & ROLE-COMMISSION-APPROVER)', () => {
  const mockPayoutRequest = {
    id: 'pay_req_001',
    connectorId: 'con_001',
    origin: 'MANUAL',
    total: '25000',
    status: 'SUBMITTED',
    submittedBy: 'usr_finance_01', // Created by Finance Exec
    submittedAt: new Date().toISOString(),
    paymentRefMasked: null,
    lines: [
      {
        id: 'pline_001',
        payableId: 'pay_001',
        amount: '25000',
        currency: 'INR',
      },
    ],
  };

  // =========================================================================
  // TC-FIN-01 QA-CA-001: SOD-03 — a payout request's submitter cannot approve it
  // (Notion Roles §4 SOD-03: approved_by <> created_by; QA plan Module 13 10B step 5)
  // No Notion role holds both payout.request and payout.approve, so the QA plan's own case is used: the Commission
  // Approver holds payout.approve, a request it submitted is locked, and a request from the Finance Executive is not.
  // =========================================================================
  test('TC-FIN-01 QA-CA-001: SOD-03 approver cannot approve a payout request they submitted', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const payoutPage = new PayoutPage(page);

    await payoutPage.showBanner(
      'Enforcing Payout Maker-Checker',
      'The approver holds payout.approve but submitted one request',
    );

    const ownRequest = {
      ...mockPayoutRequest,
      id: 'pay_req_qa_own_001',
      total: '5000',
      submittedBy: PERSONAS.commissionApprover.userId,
      lines: [{ id: 'pline_qa_own_001', payableId: 'pyb_qa_own_001', amount: '5000', currency: 'INR' }],
    };
    const approvalCalls: string[] = [];
    await page.route('**/v1/payout-requests**', async (route) => {
      if (route.request().method() === 'POST') approvalCalls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [mockPayoutRequest, ownRequest],
          meta: { nextCursor: null, limit: 50 },
        }),
      });
    });

    await authPage.loginAs(PERSONAS.commissionApprover, '/payouts');
    await expect(page.getByText('Payouts & Settlement Hub')).toBeVisible();
    await payoutPage.switchToApprovalQueue();

    const decideIn = (requestId: string) =>
      page
        .getByRole('row')
        .filter({ hasText: requestId })
        .getByRole('button', { name: /Review & Decide \(SOD-03\)/i });

    // 1. The approver's own request is locked although the approver holds payout.approve
    await payoutPage.showBanner('Own Request Locked', 'Submitter cannot approve their own payout (SOD-03)');
    await expect(decideIn('pay_req_qa_own_001')).toBeVisible();
    await expect(decideIn('pay_req_qa_own_001')).toBeDisabled();

    // 2. The Finance Executive's request stays open to the same approver, so the lock is the SOD rule, not the permission
    await payoutPage.showBanner('Independent Request Open', "Finance Executive's request can be reviewed");
    await expect(decideIn('pay_req_001')).toBeEnabled();
    expect(approvalCalls).toHaveLength(0);
    await payoutPage.pause(2500);
    await authPage.logout();
  });

  test('TC-FIN-02: Commission Approver authorizes payout request (Independent Dual Control)', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const payoutPage = new PayoutPage(page);

    await payoutPage.showBanner(
      'Authorizing Payout as Independent Checker',
      'To review payout calculations and approve bank disbursement independently',
    );

    let currentRequest = { ...mockPayoutRequest };

    // Mock payout requests & approval
    await page.route('**/v1/payout-requests**', async (route) => {
      const url = route.request().url();
      if (url.includes('/approval')) {
        currentRequest = {
          ...currentRequest,
          status: 'APPROVED',
        };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: currentRequest }),
        });
      } else if (url.includes('/pay_req_001')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: currentRequest }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [currentRequest], meta: { total: 1 } }),
        });
      }
    });

    await authPage.loginAs(PERSONAS.commissionApprover, '/payouts');
    await payoutPage.pause(1500);

    // 1. Go to "Approval Queue" tab
    await payoutPage.showBanner(
      'Approval Queue Tab',
      'Independent checker reviewing pending payout requests',
    );
    await payoutPage.switchToApprovalQueue();

    // 2. Approver is NOT the maker (usr_cfo_01 !== usr_finance_01), so button is enabled
    await payoutPage.showBanner(
      'Open Approval Review',
      'Checker opening independent maker-checker payout review',
    );
    await expect(payoutPage.reviewAndDecideBtn).toBeVisible();
    await expect(payoutPage.reviewAndDecideBtn).toBeEnabled();

    // 3. Dialog opens and approve
    await payoutPage.showBanner(
      'Justification Entry',
      'Entering decision comment: Verified against lender remittance',
    );
    await payoutPage.approvePayout('Verified against lender remittance statement; approved for payment.');

    // 4. Verify confirmation message
    await payoutPage.showBanner('Payout Approved', 'Request marked as APPROVED for payment settlement');
    await expect(page.getByText(/marked as APPROVED/i)).toBeVisible();
    await payoutPage.pause(2500);
    await authPage.logout();
  });

  test('TC-FIN-03: Payment Operations records bank UTR with validation & batch generation', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const payoutPage = new PayoutPage(page);

    await payoutPage.showBanner(
      'Recording Bank Settlement & UTR',
      'To record official bank reference numbers and mark partner payouts settled',
    );

    const approvedRequest = {
      ...mockPayoutRequest,
      status: 'APPROVED',
      approvedBy: 'usr_cfo_01',
    };

    // Mock approval and payment recording
    await page.route('**/v1/payout-requests**', async (route) => {
      const url = route.request().url();
      if (url.includes('/payment')) {
        approvedRequest.status = 'PAYMENT_RECORDED';
        approvedRequest.paymentRefMasked = 'UTR***5678';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: approvedRequest }),
        });
      } else if (url.includes('/pay_req_001')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: approvedRequest }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [approvedRequest], meta: { total: 1 } }),
        });
      }
    });

    await authPage.loginAs(PERSONAS.commissionApprover, '/payouts');
    await payoutPage.pause(1500);

    // 1. Go to "Payment Recording & Batches" tab
    await payoutPage.showBanner(
      'Payment Operations Tab',
      'Reviewing approved payouts ready for bank dispatch',
    );
    await payoutPage.switchToPaymentTab();
    await expect(page.getByText('₹25,000')).toBeVisible();
    await payoutPage.pause(1200);

    // 2. Click "Record UTR"
    await payoutPage.showBanner('Open Record UTR', 'Opening bank transaction reference modal');
    await expect(payoutPage.openRecordUtrBtn).toBeVisible();
    await payoutPage.click(payoutPage.openRecordUtrBtn, 1500);

    // 3. Test validation: empty UTR submission
    await payoutPage.showBanner('Empty UTR Validation', 'Testing required bank reference field validation');
    await payoutPage.utrInput.fill('');
    await payoutPage.click(payoutPage.submitPaymentBtn, 1500);
    await expect(page.getByText('Bank reference (UTR) is required.').first()).toBeVisible();
    await payoutPage.pause(1500);

    // 4. Fill valid UTR and submit
    await payoutPage.showBanner('Fill Valid UTR', 'Recording transaction UTR9876543210');
    await payoutPage.type(payoutPage.utrInput, 'UTR9876543210');
    await payoutPage.pause(1200);
    await payoutPage.click(payoutPage.submitPaymentBtn, 2000);

    // 5. Verify success toast / feedback
    await payoutPage.showBanner(
      'Payment Recorded',
      'Settlement confirmed & encrypted NEFT/RTGS batch generated',
    );
    await expect(page.getByText(/Payment recorded for payout/i)).toBeVisible();
    await payoutPage.pause(2500);
    await authPage.logout();
  });

  test('TC-FIN-03B: a payout whose payment is recorded stays on the page: the Paid card and the Payment Done tab', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const payoutPage = new PayoutPage(page);
    const paid = {
      ...mockPayoutRequest,
      id: 'pay_req_paid_001',
      status: 'PAYMENT_RECORDED',
      total: '2450.00',
      grossTotal: '2500.00',
      tdsTotal: '50.00',
      gstTotal: '0.00',
      paymentRefMasked: '******7465',
      paidOn: '2026-12-17T04:20:06.965+00:00',
    };
    await page.route('**/v1/payout-requests**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [paid], meta: { nextCursor: null, limit: 100 } }),
      });
    });

    await authPage.loginAs(PERSONAS.commissionApprover, '/payouts');
    await expect(page.getByTestId('payouts.stat.paid')).toContainText('1');

    // A paid payout is not an open request: the register tab is empty and says where it went.
    await expect(page.getByRole('tab', { name: '1. Payout Requests (0)' })).toBeVisible();
    await expect(page.getByText('No payout requests found.')).toBeVisible();

    // Nothing is waiting for payment, and the payment is not lost: the Payment Done tab lists it with what was paid, the masked
    // reference and the day.
    await payoutPage.switchToPaymentTab();
    await expect(page.getByText('No approved payouts waiting for payment execution.')).toBeVisible();
    await expect(page.getByRole('tab', { name: '4. Payment Done (1)' })).toBeVisible();
    await payoutPage.switchToPaymentDoneTab();
    const card = page.getByTestId('payouts.paid-card');
    await expect(card).toContainText('Payment Done (1)');
    await expect(card).toContainText('₹2,500');
    await expect(card).toContainText('₹50');
    await expect(card).toContainText('₹2,450');
    await expect(card).toContainText('******7465');
    await expect(card).toContainText('17 Dec 2026');
    await authPage.logout();
  });

  test('TC-FIN-04: Commission Plan Maker-Checker Dual Control (SOD-02)', async ({ page }) => {
    const authPage = new AuthPage(page);
    const commissionPage = new CommissionPage(page);

    await commissionPage.showBanner(
      'Governing Commission Plans Dual Control',
      'To ensure lender commission schemes require independent checker sign-off before activation',
    );

    const mockPlan = {
      id: 'cplan_qa_001',
      tenantId: 'tenant_test_001',
      lenderId: 'lnd_hdfc',
      ruleSetId: 'rset_hl_01',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
      roundingMode: 'HALF_UP',
      clawbackWindowDays: 90,
      status: 'DRAFT',
      lockVersion: 1,
      createdBy: 'usr_finance_01', // Maker was financeExec
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    let currentPlan = { ...mockPlan };

    await page.route('**/v1/commission-plans**', async (route) => {
      const url = route.request().url();
      if (url.includes('/approval')) {
        currentPlan = {
          ...currentPlan,
          status: 'ACTIVE',
        };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentPlan),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [currentPlan], meta: { total: 1 } }),
        });
      }
    });

    await page.route('**/v1/commission-calculations**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0 } }),
      });
    });

    await page.route('**/v1/commission-payables**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0 } }),
      });
    });

    await page.route('**/v1/lenders**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'lnd_hdfc', name: 'HDFC Bank', active: true }] }),
      });
    });

    await page.route('**/v1/recalculation-proposals**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    await authPage.loginAs(PERSONAS.commissionApprover, '/commission');
    await commissionPage.pause(1500);

    // 1. Verify Commission Dashboard loaded
    await commissionPage.showBanner(
      'Commission Hub Loaded',
      'Reviewing lender plans with maker-checker governance',
    );
    await expect(page.getByText('Commission Management Hub')).toBeVisible();
    await expect(page.getByText('HDFC Bank').first()).toBeVisible();
    await expect(page.getByText('rset_hl_01').first()).toBeVisible();
    await commissionPage.pause(1200);

    // 2. Checker (usr_cfo_01) sees enabled "Approve (SOD-02)" button
    await commissionPage.showBanner(
      'Independent Plan Review',
      'Checker authorizing draft commission plan under SOD-02',
    );
    await expect(commissionPage.approvePlanBtn).toBeVisible();
    await expect(commissionPage.approvePlanBtn).toBeEnabled();
    await commissionPage.approvePlan(2000);

    // 3. Verify success message and ACTIVE state transition
    await commissionPage.showBanner(
      'Commission Plan ACTIVE',
      'Plan approved and active for tranche calculations',
    );
    await expect(page.getByText(/approved and marked ACTIVE/i)).toBeVisible();
    await commissionPage.pause(2500);
    await authPage.logout();
  });

  // =========================================================================
  // TC-FIN-05 (P2-01 / TASK-141): the lender's payout grid — add a volume band and check what it would pay.
  // The Finance Executive holds commission.plan.edit, so the grid is editable while the plan is DRAFT.
  // =========================================================================
  test('TC-FIN-05: Finance Executive adds a commission slab band and previews the rate it would pay', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    const commissionPage = new CommissionPage(page);

    const draftPlan = {
      id: 'cpl_slab_demo_01',
      tenantId: 'ten_01',
      lenderId: 'lnd_hdfc',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
      roundingMode: 'HALF_UP',
      clawbackWindowDays: 90,
      ruleSetId: null,
      taxTreatment: 'FORWARD_CHARGE',
      gstRateBps: 1800,
      tdsRateBps: 200,
      status: 'DRAFT',
      approvedBy: null,
      approvedAt: null,
      lockVersion: 1,
      createdAt: new Date().toISOString(),
      createdBy: PERSONAS.financeExec.userId,
      updatedAt: new Date().toISOString(),
    };

    // The band already on the plan: the entry tier, 0 to 5L at 1.00%.
    const existingSlab = {
      id: 'cslb_demo_01',
      planId: draftPlan.id,
      productCategory: 'PL',
      volumeFrom: '0',
      volumeTo: '500000.00',
      rateBps: 100,
      flatAmount: null,
      effectiveFrom: '2026-04-01',
      effectiveTo: null,
      lockVersion: 1,
      createdAt: new Date().toISOString(),
      createdBy: PERSONAS.financeExec.userId,
    };

    const slabPosts: Array<Record<string, unknown>> = [];
    let slabList = [existingSlab];

    await page.route('**/v1/commission-calculations**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0 } }),
      });
    });
    await page.route('**/v1/commission-payables**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0 } }),
      });
    });
    await page.route('**/v1/recalculation-proposals**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });
    await page.route('**/v1/lenders**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'lnd_hdfc', name: 'HDFC Bank', active: true }] }),
      });
    });

    // Every /v1 route below is registered AFTER loginAs on purpose. Playwright keeps routes newest-first
    // (_routes.unshift), and setupPersonaSession — which loginAs calls — installs its own
    // '**/v1/commission-plans**' stub returning an empty list. Registered earlier, these would lose to it.
    await authPage.loginAs(PERSONAS.financeExec, '/commission');

    await page.route('**/v1/commission-plans*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [draftPlan], meta: { nextCursor: null, limit: 1 } }),
      });
    });

    // After the plans route, so these claim the '/slabs' calls before the broader pattern can.
    await page.route('**/v1/commission-plans/*/slabs', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        slabPosts.push(body);
        const created = {
          ...existingSlab,
          id: 'cslb_demo_02',
          volumeFrom: '500000.00',
          volumeTo: null,
          rateBps: body.rateBps as number,
        };
        slabList = [existingSlab, created];
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: slabList, meta: { nextCursor: null, limit: slabList.length } }),
      });
    });

    await page.route('**/v1/commission-plans/*/slabs/preview', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          slabId: 'cslb_demo_02',
          rateBps: 125,
          flatAmount: null,
          grossAmount: '12500.00',
          currency: 'INR',
          matched: true,
        }),
      });
    });

    // The screen already loaded against the helper's empty stub; reload so it fetches through the routes above.
    await page.reload();
    await expect(page.getByText('Commission Management Hub')).toBeVisible();

    // 1. Open the grid for the draft plan
    await commissionPage.showBanner(
      'Lender Payout Grid',
      'Volume bands decide the rate a tranche is priced at',
    );
    await commissionPage.openSlabTab();
    await commissionPage.selectSlabPlan('HDFC Bank');
    await expect(page.getByText('₹0 – ₹5,00,000')).toBeVisible();

    // 2. Add the open-ended top band at 1.25%
    await commissionPage.showBanner('Adding the Top Band', '₹5,00,000 and above at 1.25%');
    await commissionPage.addSlabBand({ volumeFrom: '500000', volumeTo: '', ratePercent: '1.25' });

    // The rate is typed as a percentage and must reach the API as basis points: 1.25% is 125 bps, never 1.25.
    expect(slabPosts).toHaveLength(1);
    expect(slabPosts[0]).toMatchObject({ productCategory: 'PL', rateBps: 125, volumeTo: null });
    await expect(page.getByText('₹5,00,000 and above')).toBeVisible();

    // 3. Ask the grid what a month at 10L would pay
    await commissionPage.showBanner('Checking the Grid', '₹10,00,000 in PL this month');
    await commissionPage.previewSlab('1000000');
    const preview = page.getByTestId('commission.slab-preview-result');
    await expect(preview).toContainText('1.25%');
    await expect(preview).toContainText('₹12,500');
    await commissionPage.pause(2000);
    await authPage.logout();
  });

  // =========================================================================
  // TC-FIN-06 (P2-01 / TASK-141): the month's commission invoice to one lender. The browser sends only the
  // lender and the month — the amount, the tax and the serial number are the API's to decide.
  // =========================================================================
  test('TC-FIN-06: Finance Executive generates the monthly lender commission invoice', async ({ page }) => {
    const authPage = new AuthPage(page);
    const commissionPage = new CommissionPage(page);

    const generatePosts: Array<Record<string, unknown>> = [];
    await page.route('**/v1/invoices/lender-commission', async (route) => {
      generatePosts.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'inv_demo_01',
          tenantId: 'ten_01',
          direction: 'TO_LENDER',
          number: 'CI/26-27/000123',
          date: '2026-11-30',
          dueDate: null,
          amount: 118000,
          currency: 'INR',
          taxFields: { gstRate: 0.18, gstAmount: 18000 },
          status: 'DRAFT',
          calculationIds: ['ccal_01', 'ccal_02'],
          periodMonth: '2026-11',
          partyId: 'lnd_hdfc',
          partyName: 'HDFC Bank',
          notes: null,
          lockVersion: 1,
          createdAt: new Date().toISOString(),
          createdBy: PERSONAS.financeExec.userId,
          updatedAt: new Date().toISOString(),
          updatedBy: PERSONAS.financeExec.userId,
        }),
      });
    });

    await page.route('**/v1/invoices?**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], nextCursor: null }),
      });
    });
    await page.route('**/v1/lenders**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'lnd_hdfc', name: 'HDFC Bank', active: true, status: 'ACTIVE' }],
        }),
      });
    });

    await authPage.loginAs(PERSONAS.financeExec, '/invoices');
    await expect(page.getByText('Invoices & Statements')).toBeVisible();

    await commissionPage.showBanner('Billing the Lender', "One invoice for the month's earned commission");
    await commissionPage.click(page.getByTestId('invoices.generate-lender-invoice'));
    await commissionPage.selectLenderForInvoice('HDFC Bank');
    await page.getByTestId('invoices.generate-month').fill('2026-11');
    await commissionPage.click(page.getByTestId('invoices.generate-submit'), 1800);

    expect(generatePosts).toEqual([{ lenderId: 'lnd_hdfc', month: '2026-11' }]);
    // The serial is what the lender and the GST return will both quote, so the confirmation leads with it.
    await expect(page.getByText('CI/26-27/000123')).toBeVisible();
    await commissionPage.pause(2000);
    await authPage.logout();
  });
});
