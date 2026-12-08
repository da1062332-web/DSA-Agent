// apps/api/test/finance.spec.ts — owner: Developer 5 (Bhushan)
// Test coverage for Module 30: Commission and Payouts (MOD-COM / MOD-PAY)
import type { PermissionCode, RequestContext, Tx, TxRunner } from '@dsa/contracts';
import { FakeConnectorPayoutAccountPort } from '@dsa/contracts/fakes';
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { decryptPaymentRef } from '../src/modules/finance/crypto';
import { FinanceService } from '../src/modules/finance/finance-service';
import type {
  AdjustmentRow,
  CommissionCalculationRow,
  CommissionPayableRow,
  CommissionPlanRow,
  CommissionPlanSlabRow,
  FinanceRepository,
  PayoutApprovalRow,
  PayoutBatchRow,
  PayoutLineRow,
  PayoutRequestRow,
  RecalculationProposalRow,
} from '../src/modules/finance/repository';
import { InMemoryFinancialStorage } from '../src/modules/finance/storage';
import { InMemoryFinanceRepository } from './finance-test-repo';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const fakeTxRunner: TxRunner = {
  withTenantTx: async (_ctx, fn) => fn({} as any),
};

const appWith = (...grants: PermissionCode[]) =>
  createTestApp({
    auth: fakeAuth(
      testPrincipal({
        grants: grants.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
      }),
    ),
    deps: { txRunner: fakeTxRunner },
  });

describe('Module 30 Part A: Commission (MOD-COM)', () => {
  it('TC-COM-001 POST /v1/commission-plans enforces permission commission.plan.edit', async () => {
    const app = appWith('lead.read');
    const res = await request(app).post('/v1/commission-plans').send({
      lenderId: 'lnd_01J00000000000000000000000',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('TC-COM-002 PATCH /v1/commission-plans/:id requires If-Match header', async () => {
    const app = appWith('commission.plan.edit');
    const res = await request(app).patch('/v1/commission-plans/cpl_01J00000000000000000000000').send({
      basis: 'NET_LOAN',
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toContain('If-Match');
  });

  it('TC-COM-003 POST /v1/commission-plans/:id/approval requires commission.plan.approve', async () => {
    const app = appWith('commission.plan.edit');
    const res = await request(app)
      .post('/v1/commission-plans/cpl_01J00000000000000000000000/approval')
      .set('If-Match', '"0"')
      .send({
        comment: 'Approved for Q4',
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('TC-COM-004 POST /v1/clawbacks requires adjustment.create permission', async () => {
    const app = appWith('lead.read');
    const res = await request(app).post('/v1/clawbacks').send({
      amount: '15000.00',
      reason: 'Early foreclosure within 60 days',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('TC-COM-004b calculateCommission accepts commission.calculate only; finance.view alone is refused (FIN-01)', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const tx = {} as Tx;
    const forbiddenCtx: RequestContext = {
      principal: testPrincipal({ grants: [{ code: 'lead.read', scope: 'TENANT', branchIds: [] }] }),
      correlationId: 'c1',
      now: new Date(),
    };
    const validCalc = {
      lenderId: 'lnd_01J00000000000000000000000',
      trancheId: 'tranche_01J0000000000000001',
      eventDate: '2026-10-13',
      currency: 'INR' as const,
      basisAmount: '100000.00',
    };

    await expect(service.calculateCommission(tx, forbiddenCtx, validCalc)).rejects.toThrowError(
      /commission\.calculate/,
    );

    const calcCtx: RequestContext = {
      principal: testPrincipal({
        grants: [{ code: 'commission.calculate', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'c2',
      now: new Date(),
    };
    // With commission.calculate, authz passes (reaches repo logic, which throws because no active plan exists)
    await expect(service.calculateCommission(tx, calcCtx, validCalc)).rejects.toThrowError(
      /No active commission plan/,
    );

    const viewCtx: RequestContext = {
      principal: testPrincipal({ grants: [{ code: 'finance.view', scope: 'TENANT', branchIds: [] }] }),
      correlationId: 'c3',
      now: new Date(),
    };
    // FIN-01: a read permission no longer creates calculations and payables
    await expect(service.calculateCommission(tx, viewCtx, validCalc)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('TC-COM-005 Full Commission Workflow: plan creation, SOD-02 approval, disbursement calculation and clawback', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const editorCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_editor0000000000000000001',
        grants: [
          { code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] },
          { code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.create', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.approve', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-com-01',
      now: new Date(),
    };
    const approverCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_approver000000000000000002',
        grants: [
          { code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.approve', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-com-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    // 1. Create commission plan in DRAFT
    const plan = await service.createCommissionPlan(tx, editorCtx, {
      lenderId: 'lnd_01J00000000000000000000000',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
      roundingMode: 'ROUND_HALF_UP',
      clawbackWindowDays: 90,
      defaultRate: 0.02, // 2%
      status: 'DRAFT',
    });
    expect(plan.id).toMatch(/^cpl_/);
    expect(plan.status).toBe('DRAFT');

    // 2. SOD-02 Check: Editor cannot approve their own plan!
    await expect(
      service.approveCommissionPlan(tx, editorCtx, plan.id, 0, { comment: 'Self approve' }),
    ).rejects.toThrowError(/SOD-02/);

    // 3. Different approver approves the plan
    const approvedPlan = await service.approveCommissionPlan(tx, approverCtx, plan.id, 0, {
      comment: 'Approved by Finance Head',
    });
    expect(approvedPlan.status).toBe('ACTIVE');

    // 4. Disbursement Event from Adwait triggers commission calculation
    // Disbursed Rs. 5,000,000; Lender rate 2%; Connector split 70%
    const calcResult = await service.calculateCommission(tx, editorCtx, {
      lenderId: 'lnd_01J00000000000000000000000',
      trancheId: 'tranche_01J0000000000000001',
      eventDate: '2026-10-13',
      currency: 'INR',
      basisAmount: '5000000.00',
      customRate: 0.02,
      connectorId: 'con_01J00000000000000000000000',
      connectorShareRate: 0.7,
    });
    expect(calcResult.calculation.id).toMatch(/^ccal_/);
    expect(calcResult.calculation.grossAmount).toBe('100000.00'); // 2% of 5,000,000 = 100,000
    expect(calcResult.payable?.amount).toBe('70000.00'); // 70% of 100,000 = 70,000
    expect(calcResult.payable?.state).toBe('ELIGIBLE');

    // 5. Clawback flow: Borrower defaults within 90 days
    const clawback = await service.createClawback(tx, editorCtx, {
      calculationId: calcResult.calculation.id,
      payableId: calcResult.payable?.id,
      amount: '70000.00',
      reason: 'Loan defaulted on Day 45',
      evidenceRef: 'doc_evidence_default_01',
    });
    expect(clawback.id).toMatch(/^adj_/);
    expect(clawback.status).toBe('PENDING');

    // Payable should be put ON_HOLD
    const heldPayable = await repo.findCommissionPayableById(
      tx,
      editorCtx.principal.tenantId,
      calcResult.payable!.id,
    );
    expect(heldPayable?.state).toBe('ON_HOLD');

    // SOD-07 Check: Editor cannot approve their own clawback
    await expect(service.approveClawback(tx, editorCtx, clawback.id)).rejects.toThrowError(/SOD-07/);

    // Approver approves clawback
    const approvedClawback = await service.approveClawback(tx, approverCtx, clawback.id);
    expect(approvedClawback.status).toBe('APPROVED');

    // Payable should now be REVERSED
    const reversedPayable = await repo.findCommissionPayableById(
      tx,
      editorCtx.principal.tenantId,
      calcResult.payable!.id,
    );
    expect(reversedPayable?.state).toBe('REVERSED');
  });

  it("TC-COM-008 Commission plan tenant isolation: Tenant B cannot access Tenant A's plan", async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const ctxA: RequestContext = {
      principal: testPrincipal({
        tenantId: 'ten_tenantA000000000000000001',
        grants: [{ code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-cpl-iso-01',
      now: new Date(),
    };
    const ctxB: RequestContext = {
      principal: testPrincipal({
        tenantId: 'ten_tenantB000000000000000002',
        grants: [{ code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-cpl-iso-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const plan = await service.createCommissionPlan(tx, ctxA, {
      lenderId: 'lnd_01J00000000000000000000001',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
    });

    // Tenant B cannot retrieve it -> 404 NOT_FOUND
    await expect(service.getCommissionPlan(tx, ctxB, plan.id)).rejects.toThrowError(/not found/i);

    // Tenant B cannot update it -> 404 VERSION_CONFLICT / NOT_FOUND
    await expect(
      service.updateCommissionPlan(tx, ctxB, plan.id, 0, { basis: 'NET_LOAN' }),
    ).rejects.toThrowError(/version conflict|not found/i);
  });

  it('TC-COM-009 Stale version handling on commission plan update and approval throws VERSION_CONFLICT', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const editorCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_editor0000000000000000001',
        grants: [{ code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-cpl-occ-01',
      now: new Date(),
    };
    const approverCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_approver000000000000000002',
        grants: [{ code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-cpl-occ-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const plan = await service.createCommissionPlan(tx, editorCtx, {
      lenderId: 'lnd_01J00000000000000000000001',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
    });

    // Update with wrong lock version (e.g. 5 instead of 0) throws VERSION_CONFLICT
    await expect(
      service.updateCommissionPlan(tx, editorCtx, plan.id, 5, { basis: 'NET_LOAN' }),
    ).rejects.toThrowError(/version conflict/i);

    // Approval with wrong lock version (e.g. 5 instead of 0) throws VERSION_CONFLICT
    await expect(
      service.approveCommissionPlan(tx, approverCtx, plan.id, 5, { comment: 'Approved' }),
    ).rejects.toThrowError(/version conflict/i);
  });

  it('TC-COM-010 Commission calculation rejected if plan is in DRAFT (not ACTIVE)', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const ctx: RequestContext = {
      principal: testPrincipal({
        grants: [
          { code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-calc-draft-01',
      now: new Date(),
    };
    const tx = {} as Tx;

    // Create plan in DRAFT status
    await service.createCommissionPlan(tx, ctx, {
      lenderId: 'lnd_draft_01',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
      status: 'DRAFT',
    });

    // Calling calculateCommission without active plan MUST throw INVALID_STATE
    await expect(
      service.calculateCommission(tx, ctx, {
        lenderId: 'lnd_draft_01',
        trancheId: 'trn_01',
        basisAmount: '1000000.00',
        currency: 'INR',
      }),
    ).rejects.toThrowError(/No active commission plan found/);
  });

  it('TC-COM-011 Financial precision and half-up rounding test without floating-point drift', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const creatorCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker001',
        grants: [
          { code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-round-01',
      now: new Date(),
    };
    const approverCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_approver002',
        grants: [{ code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-round-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const plan = await service.createCommissionPlan(tx, creatorCtx, {
      lenderId: 'lnd_round_01',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
      roundingMode: 'ROUND_HALF_UP',
      defaultRate: 0.012345, // 1.2345%
    });
    await service.approveCommissionPlan(tx, approverCtx, plan.id, 0, {});

    // Disbursed Rs. 1,234,567.89, Lender Rate: 1.2345% (0.012345), Connector Share Rate: 67.89% (0.6789)
    // 1234567.89 * 0.012345 = 15240.74060195 => 15240.74 INR (1524074 paise)
    // 15240.74 * 0.6789 = 10346.938386 => 10346.94 INR (1034694 paise)
    const result = await service.calculateCommission(tx, creatorCtx, {
      lenderId: 'lnd_round_01',
      trancheId: 'trn_round_01',
      basisAmount: '1234567.89',
      customRate: 0.012345,
      currency: 'INR',
      connectorId: 'con_round_01',
      connectorShareRate: 0.6789,
    });

    expect(result.calculation.grossAmount).toBe('15240.74');
    expect(result.payable?.amount).toBe('10346.94');
  });
});

describe('Module 30 Part B: Payouts (MOD-PAY)', () => {
  it('TC-PAY-001 POST /v1/payout-requests enforces payout.request permission', async () => {
    const app = appWith('lead.read');
    const res = await request(app)
      .post('/v1/payout-requests')
      .send({
        connectorId: 'con_01J00000000000000000000000',
        payableIds: ['cpay_01J00000000000000000000000'],
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('TC-PAY-002 POST /v1/payout-requests validates payableIds array is non-empty', async () => {
    const app = appWith('payout.request');
    const res = await request(app).post('/v1/payout-requests').send({
      connectorId: 'con_01J00000000000000000000000',
      payableIds: [],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('TC-PAY-003 POST /v1/payout-requests/:id/approval requires payout.approve', async () => {
    const app = appWith('payout.request');
    const res = await request(app).post('/v1/payout-requests/prq_01J00000000000000000000000/approval').send({
      decision: 'APPROVED',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('TC-PAY-004 POST /v1/payout-requests/:id/payment requires payout.record_payment', async () => {
    const app = appWith('payout.approve');
    const res = await request(app).post('/v1/payout-requests/prq_01J00000000000000000000000/payment').send({
      paymentRef: 'UTR987654321',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('TC-PAY-005 Full Payout Workflow: request, SOD-03 approval, payment recording, and batch generation', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const creatorCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_payout_maker000000000001',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.approve', scope: 'TENANT', branchIds: [] },
          { code: 'payout.record_payment', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-pay-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_payout_checker0000000002',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-pay-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    // Seed 2 eligible payables for a connector
    const payable1Id = 'cpay_01J00000000000000000000001';
    const payable2Id = 'cpay_01J00000000000000000000002';
    await repo.insertCommissionPayable(tx, {
      id: payable1Id,
      tenant_id: creatorCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000001',
      connector_id: 'con_01J00000000000000000000000',
      share_rate: '0.700000',
      amount: '25000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: creatorCtx.principal.id,
      updated_at: new Date(),
      updated_by: creatorCtx.principal.id,
    });
    await repo.insertCommissionPayable(tx, {
      id: payable2Id,
      tenant_id: creatorCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000002',
      connector_id: 'con_01J00000000000000000000000',
      share_rate: '0.700000',
      amount: '15000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: creatorCtx.principal.id,
      updated_at: new Date(),
      updated_by: creatorCtx.principal.id,
    });

    // 1. Create Payout Request
    const payoutReq = await service.createPayoutRequest(tx, creatorCtx, {
      connectorId: 'con_01J00000000000000000000000',
      origin: 'FINANCE',
      payableIds: [payable1Id as any, payable2Id as any],
    });
    expect(payoutReq.id).toMatch(/^prq_/);
    expect(payoutReq.total).toBe('40000.00'); // 25,000 + 15,000
    expect(payoutReq.status).toBe('SUBMITTED');

    // Payables should be set to IN_PAYOUT
    const p1 = await repo.findCommissionPayableById(tx, creatorCtx.principal.tenantId, payable1Id);
    expect(p1?.state).toBe('IN_PAYOUT');

    // 2. SOD-03 Check: Creator cannot approve their own payout request!
    await expect(
      service.approvePayoutRequest(tx, creatorCtx, payoutReq.id, { decision: 'APPROVED' }),
    ).rejects.toThrowError(/SOD-03/);

    // 3. Checker approves
    const approval = await service.approvePayoutRequest(tx, checkerCtx, payoutReq.id, {
      decision: 'APPROVED',
      comment: 'Verified KYC and bank details',
    });
    expect(approval.decision).toBe('APPROVED');

    // 4. Record payment (Maker records UTR reference)
    const paidPayout = await service.recordPayoutPayment(tx, creatorCtx, payoutReq.id, {
      paymentRef: 'HDFCN26101389472',
      paidOn: new Date().toISOString(),
    });
    expect(paidPayout.status).toBe('PAYMENT_RECORDED');
    expect(paidPayout.paymentRefMasked).toBe('******9472');

    // Payables should now be marked PAID
    const p1Paid = await repo.findCommissionPayableById(tx, creatorCtx.principal.tenantId, payable1Id);
    expect(p1Paid?.state).toBe('PAID');

    // 5. Generate Bank Batch
    const batch = await service.createPayoutBatch(tx, creatorCtx, {
      payoutIds: [payoutReq.id as any],
    });
    expect(batch.id).toMatch(/^pbt_/);
    expect(batch.fileSha256).toBeDefined();
    expect(batch.status).toBe('GENERATED');
  });

  it('TC-COM-006 Recalculation proposal lifecycle: creation, SOD-07 rejection on self-approval, and checker approval with supersession', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const proposerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_proposer000000000001',
        grants: [
          { code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.create', scope: 'TENANT', branchIds: [] },
          { code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.approve', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-recp-01',
      now: new Date(),
    };
    const approverCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_approver000000000002',
        grants: [
          { code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.approve', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-recp-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    // Seed existing calculation and payable
    const calcId = 'ccal_01J00000000000000000000010';
    const payId = 'cpay_01J00000000000000000000010';
    await repo.insertCommissionCalculation(tx, {
      id: calcId,
      tenant_id: proposerCtx.principal.tenantId,
      lender_id: 'lnd_01J00000000000000000000001',
      tranche_id: 'trn_01J00000000000000000000010',
      application_id: null,
      lender_case_id: 'case_01J00000000000000000000010',
      event_date: new Date(),
      basis_amount: '1000000.00',
      rate: '0.015000',
      rate_type: 'PERCENTAGE',
      slab_id: null,
      product_category: null,
      cap: null,
      gross_amount: '15000.00',
      currency: 'INR',
      calc_kind: 'EARNED',
      rule_set_version_id: null,
      decision_record_id: null,
      inputs_hash: null,
      status: 'CALCULATED',
      supersedes_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: proposerCtx.principal.id,
      updated_at: new Date(),
      updated_by: proposerCtx.principal.id,
    });
    await repo.insertCommissionPayable(tx, {
      id: payId,
      tenant_id: proposerCtx.principal.tenantId,
      calculation_id: calcId,
      connector_id: 'con_01J00000000000000000000010',
      share_rate: '0.700000',
      amount: '10500.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: proposerCtx.principal.id,
      updated_at: new Date(),
      updated_by: proposerCtx.principal.id,
    });

    // 1. Create Recalculation Proposal
    const proposal = await service.createRecalculationProposal(tx, proposerCtx, {
      reason: 'Slab tier adjustment retroactive to disbursement',
      affectedCalculationIds: [calcId as any],
      preview: { proposedGrossAmount: '20000.00' },
    });
    expect(proposal.id).toMatch(/^recp_/);
    expect(proposal.status).toBe('PENDING');

    // 2. SOD-07 Enforcement: Proposer cannot approve their own proposal!
    await expect(
      service.approveRecalculationProposal(tx, proposerCtx, proposal.id, {
        comment: 'Self approval attempt',
      }),
    ).rejects.toThrowError(/SOD-07/);

    // 3. Checker approves proposal
    const approvalResult = await service.approveRecalculationProposal(tx, approverCtx, proposal.id, {
      comment: 'Approved by Finance VP',
    });
    expect(approvalResult.status).toBe('APPROVED');
    expect(approvalResult.approvedBy).toBe(approverCtx.principal.id);
    expect(approvalResult.approvedAt).toBeDefined();

    // Old calculation should be SUPERSEDED and old payable REVERSED
    const oldCalc = await repo.findCommissionCalculationById(tx, proposerCtx.principal.tenantId, calcId);
    expect(oldCalc?.status).toBe('SUPERSEDED');
    const oldPayable = await repo.findCommissionPayableById(tx, proposerCtx.principal.tenantId, payId);
    expect(oldPayable?.state).toBe('REVERSED');
  });

  it('TC-PAY-006 Payout approval blocks if any constituent payable is placed ON_HOLD', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker0000000000000001',
        grants: [{ code: 'payout.request', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-hold-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker00000000000002',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-hold-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01J00000000000000000000099';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000099',
      connector_id: 'con_01J00000000000000000000099',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const payout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_01J00000000000000000000099',
      origin: 'CONNECTOR',
      payableIds: [pId as any],
    });

    // An external dispute places the payable ON_HOLD before approval
    await repo.updateCommissionPayableState(tx, makerCtx.principal.tenantId, pId, 'ON_HOLD');

    // Checker tries to approve -> MUST throw 409 INVALID_STATE / PAYABLE_ON_HOLD
    await expect(
      service.approvePayoutRequest(tx, checkerCtx, payout.id, { decision: 'APPROVED' }),
    ).rejects.toThrowError(/PAYABLE_ON_HOLD/);
  });

  it('TC-PAY-007 Duplicate payout prevention: cannot include payable already in live payout (BR-DOM-025)', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker0000000000000001',
        grants: [{ code: 'payout.request', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-dup-01',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01J00000000000000000000088';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000088',
      connector_id: 'con_01J00000000000000000000088',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    // Create first payout
    await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_01J00000000000000000000088',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });

    // Second payout with same payable MUST fail
    await expect(
      service.createPayoutRequest(tx, makerCtx, {
        connectorId: 'con_01J00000000000000000000088',
        origin: 'FINANCE',
        payableIds: [pId as any],
      }),
    ).rejects.toThrowError(/already included/);
  });

  it('TC-PAY-008 Payout cancellation returns payables to ELIGIBLE', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker0000000000000001',
        grants: [{ code: 'payout.request', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-cancel-01',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01J00000000000000000000077';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000077',
      connector_id: 'con_01J00000000000000000000077',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const payout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_01J00000000000000000000077',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });

    // Cancel payout
    const res = await service.cancelPayoutRequest(tx, makerCtx, payout.id, { reason: 'Incorrect batching' });
    expect(res.status).toBe('CANCELLED');

    // Payable should be returned to ELIGIBLE
    const payableAfter = await repo.findCommissionPayableById(tx, makerCtx.principal.tenantId, pId);
    expect(payableAfter?.state).toBe('ELIGIBLE');
  });

  it('TC-COM-007 Clawback rejection returns payable to ELIGIBLE', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker0000000000000001',
        grants: [
          { code: 'adjustment.create', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.approve', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-claw-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker00000000000002',
        grants: [{ code: 'adjustment.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-claw-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01J00000000000000000000066';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000066',
      connector_id: 'con_01J00000000000000000000066',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    // Create clawback
    const clawback = await service.createClawback(tx, makerCtx, {
      payableId: pId as any,
      amount: '5000.00',
      reason: 'Premature loan prepayment',
    });
    expect(clawback.status).toBe('PENDING');

    // Payable should be placed ON_HOLD
    const pOnHold = await repo.findCommissionPayableById(tx, makerCtx.principal.tenantId, pId);
    expect(pOnHold?.state).toBe('ON_HOLD');

    // Reject clawback
    const rej = await service.rejectClawback(tx, checkerCtx, clawback.id);
    expect(rej.status).toBe('REJECTED');

    // Payable should be returned to ELIGIBLE
    const pEligible = await repo.findCommissionPayableById(tx, makerCtx.principal.tenantId, pId);
    expect(pEligible?.state).toBe('ELIGIBLE');
  });

  it("TC-PAY-009 Payout request and payable tenant isolation: Tenant B cannot access Tenant A's payout", async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const ctxA: RequestContext = {
      principal: testPrincipal({
        tenantId: 'ten_tenantA000000000000000001',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-pay-iso-01',
      now: new Date(),
    };
    const ctxB: RequestContext = {
      principal: testPrincipal({
        tenantId: 'ten_tenantB000000000000000002',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-pay-iso-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01J00000000000000000000055';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: ctxA.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000055',
      connector_id: 'con_01J00000000000000000000055',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: ctxA.principal.id,
      updated_at: new Date(),
      updated_by: ctxA.principal.id,
    });

    const payout = await service.createPayoutRequest(tx, ctxA, {
      connectorId: 'con_01J00000000000000000000055',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });

    // Tenant B cannot retrieve Tenant A's payout -> NOT_FOUND
    await expect(service.getPayoutRequest(tx, ctxB, payout.id)).rejects.toThrowError(/not found/i);

    // Tenant B cannot create payout using Tenant A's payable -> NOT_FOUND
    await expect(
      service.createPayoutRequest(tx, ctxB, {
        connectorId: 'con_01J00000000000000000000055',
        origin: 'FINANCE',
        payableIds: [pId as any],
      }),
    ).rejects.toThrowError(/not found/i);
  });

  it('TC-PAY-010 Invalid state transitions on payout requests and payable states', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker_trans_01',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.record_payment', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-trans-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker_trans_02',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-trans-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01J00000000000000000000044';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000044',
      connector_id: 'con_01J00000000000000000000044',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const payout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_01J00000000000000000000044',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });

    // 1. Payment recording on SUBMITTED (unapproved) payout MUST fail with INVALID_STATE
    await expect(
      service.recordPayoutPayment(tx, makerCtx, payout.id, {
        paymentRef: 'UTR12345',
        paidOn: new Date().toISOString(),
      }),
    ).rejects.toThrowError(/not APPROVED/);

    // Cancel the payout
    await service.cancelPayoutRequest(tx, makerCtx, payout.id, { reason: 'Cancelled by test' });

    // 2. Approving a CANCELLED payout MUST fail with INVALID_STATE
    await expect(
      service.approvePayoutRequest(tx, checkerCtx, payout.id, { decision: 'APPROVED' }),
    ).rejects.toThrowError(/Only SUBMITTED payout requests can be approved/);

    // 3. Creating payout with payable in ON_HOLD state MUST fail with INVALID_STATE
    await repo.updateCommissionPayableState(tx, makerCtx.principal.tenantId, pId, 'ON_HOLD');
    await expect(
      service.createPayoutRequest(tx, makerCtx, {
        connectorId: 'con_01J00000000000000000000044',
        origin: 'FINANCE',
        payableIds: [pId as any],
      }),
    ).rejects.toThrowError(/not in ELIGIBLE state/);
  });

  it('TC-PAY-011 Duplicate payable detection in payout request creation throws VALIDATION_ERROR', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const ctx: RequestContext = {
      principal: testPrincipal({
        grants: [{ code: 'payout.request', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-dup-in-req-01',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01J00000000000000000000033';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: ctx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000033',
      connector_id: 'con_01J00000000000000000000033',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: ctx.principal.id,
      updated_at: new Date(),
      updated_by: ctx.principal.id,
    });

    // Same payable specified twice in the array
    await expect(
      service.createPayoutRequest(tx, ctx, {
        connectorId: 'con_01J00000000000000000000033',
        origin: 'FINANCE',
        payableIds: [pId as any, pId as any],
      }),
    ).rejects.toThrowError(/Duplicate payable IDs provided/);
  });

  it('TC-PAY-012 Maker-Checker segregation of duties violations (SOD-02, SOD-03, SOD-07)', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const userCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_dual_role_user',
        grants: [
          { code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] },
          { code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] },
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.approve', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.create', scope: 'TENANT', branchIds: [] },
          { code: 'adjustment.approve', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-sod-01',
      now: new Date(),
    };
    const tx = {} as Tx;

    // 1. SOD-02: User creates plan, tries to approve own plan -> throws SOD_VIOLATION
    const plan = await service.createCommissionPlan(tx, userCtx, {
      lenderId: 'lnd_sod_01',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
    });
    await expect(service.approveCommissionPlan(tx, userCtx, plan.id, 0, {})).rejects.toThrowError(/SOD-02/);

    // 2. SOD-03: User creates payout request, tries to approve own payout -> throws SOD_VIOLATION
    const pId = 'cpay_01J00000000000000000000022';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: userCtx.principal.tenantId,
      calculation_id: 'ccal_01J00000000000000000000022',
      connector_id: 'con_sod_01',
      share_rate: '0.700000',
      amount: '5000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: userCtx.principal.id,
      updated_at: new Date(),
      updated_by: userCtx.principal.id,
    });
    const payout = await service.createPayoutRequest(tx, userCtx, {
      connectorId: 'con_sod_01',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });
    await expect(
      service.approvePayoutRequest(tx, userCtx, payout.id, { decision: 'APPROVED' }),
    ).rejects.toThrowError(/SOD-03/);

    // 3. SOD-07: User creates recalculation proposal, tries to approve own proposal -> throws SOD_VIOLATION
    const proposal = await service.createRecalculationProposal(tx, userCtx, {
      reason: 'Testing SOD',
      affectedCalculationIds: ['ccal_01J00000000000000000000022' as any],
      preview: {},
    });
    await expect(service.approveRecalculationProposal(tx, userCtx, proposal.id, {})).rejects.toThrowError(
      /SOD-07/,
    );
  });

  it('TC-COM-012 Large amount calculations and boundary conditions (100 Crore)', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const ctx: RequestContext = {
      principal: testPrincipal({
        grants: [
          { code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] },
          { code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-large-01',
      now: new Date(),
    };
    const tx = {} as Tx;

    const plan = await service.createCommissionPlan(tx, ctx, {
      lenderId: 'lnd_large_01',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
    });
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_large_checker_01',
        grants: [{ code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-large-02',
      now: new Date(),
    };
    await service.approveCommissionPlan(tx, checkerCtx, plan.id, 0, {});

    // Rs. 100 Crore = 1,000,000,000.00 INR (10^11 paise)
    const result = await service.calculateCommission(tx, ctx, {
      lenderId: 'lnd_large_01',
      trancheId: 'trn_large_01',
      basisAmount: '1000000000.00',
      customRate: 0.02,
      currency: 'INR',
      connectorId: 'con_large_01',
      connectorShareRate: 0.7,
    });

    expect(result.calculation.grossAmount).toBe('20000000.00'); // 2 Crore
    expect(result.payable?.amount).toBe('14000000.00'); // 1.4 Crore
  });

  it('TC-COM-013 Duplicate commission calculation rejection on same tranche (BR-DOM-023)', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const ctx: RequestContext = {
      principal: testPrincipal({
        grants: [
          { code: 'commission.plan.edit', scope: 'TENANT', branchIds: [] },
          { code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] },
          { code: 'finance.view', scope: 'TENANT', branchIds: [] },
          { code: 'commission.calculate', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-dup-tranche-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_dup_checker_01',
        grants: [{ code: 'commission.plan.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-dup-tranche-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const plan = await service.createCommissionPlan(tx, ctx, {
      lenderId: 'lnd_dup_01',
      qualifyingEvent: 'DISBURSEMENT',
      basis: 'DISBURSED_AMOUNT',
    });
    await service.approveCommissionPlan(tx, checkerCtx, plan.id, 0, {});

    // First calculation succeeds
    await service.calculateCommission(tx, ctx, {
      lenderId: 'lnd_dup_01',
      trancheId: 'trn_dup_01',
      basisAmount: '500000.00',
      currency: 'INR',
      // P2-01: this test is about rejecting the second calculation, not about pricing, so the rate is given by hand.
      customRate: 0.015,
    });

    // Second calculation for identical tranche MUST reject with DUPLICATE_ENTRY
    await expect(
      service.calculateCommission(tx, ctx, {
        lenderId: 'lnd_dup_01',
        trancheId: 'trn_dup_01',
        basisAmount: '500000.00',
        currency: 'INR',
        customRate: 0.015,
      }),
    ).rejects.toThrowError(/already exists for tranche/i);
  });

  it('TC-PAY-013 Concurrent race conditions: Promise.all parallel payout requests for same payable', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const ctx: RequestContext = {
      principal: testPrincipal({
        grants: [{ code: 'payout.request', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-race-01',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_race_001';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: ctx.principal.tenantId,
      calculation_id: 'ccal_race_001',
      connector_id: 'con_race_001',
      share_rate: '0.700000',
      amount: '10000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: ctx.principal.id,
      updated_at: new Date(),
      updated_by: ctx.principal.id,
    });

    // Dispatch two concurrent payout requests attempting to claim the exact same payable
    const results = await Promise.allSettled([
      service.createPayoutRequest(tx, ctx, {
        connectorId: 'con_race_001',
        origin: 'FINANCE',
        payableIds: [pId as any],
      }),
      service.createPayoutRequest(tx, ctx, {
        connectorId: 'con_race_001',
        origin: 'FINANCE',
        payableIds: [pId as any],
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    // Exactly one must succeed and one must be rejected
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const rejReason = (rejected[0] as PromiseRejectedResult).reason;
    expect(rejReason.message).toMatch(
      /already included in live payout request|not in ELIGIBLE state|already included in an active payout line|uq_payout_line_once/i,
    );
  });

  it('TC-PAY-014 Complete lifecycle state tracking: rejection path and payment failure path verify consistent states', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_lifecycle_maker',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.record_payment', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-lc-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_lifecycle_checker',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-lc-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    // --- Path A: Rejection Path ---
    const p1Id = 'cpay_lc_01';
    await repo.insertCommissionPayable(tx, {
      id: p1Id,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_lc_01',
      connector_id: 'con_lc_01',
      share_rate: '0.700000',
      amount: '8000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const payoutA = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_lc_01',
      origin: 'FINANCE',
      payableIds: [p1Id as any],
    });
    expect(payoutA.status).toBe('SUBMITTED');

    // Checker rejects
    const rejectedAppr = await service.approvePayoutRequest(tx, checkerCtx, payoutA.id, {
      decision: 'REJECTED',
      comment: 'Bank IFSC code mismatch',
    });
    expect(rejectedAppr.status).toBe('REJECTED');

    // Verify consistency: lines REMOVED and payable back to ELIGIBLE
    const p1After = await repo.findCommissionPayableById(tx, makerCtx.principal.tenantId, p1Id);
    expect(p1After?.state).toBe('ELIGIBLE');
    const linesA = await repo.listPayoutLines(tx, makerCtx.principal.tenantId, payoutA.id);
    expect(linesA[0]?.status).toBe('REMOVED');

    // --- Path B: Payment Failure Path ---
    const payoutB = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_lc_01',
      origin: 'FINANCE',
      payableIds: [p1Id as any],
    });
    await service.approvePayoutRequest(tx, checkerCtx, payoutB.id, { decision: 'APPROVED' });

    // Payment failed at bank
    const failedPayout = await service.recordPayoutFailure(tx, makerCtx, payoutB.id, {
      failureReason: 'Beneficiary account frozen',
    });
    expect(failedPayout.status).toBe('PAYMENT_FAILED');
    expect(failedPayout.failureReason).toBe('Beneficiary account frozen');

    // Verify consistency: lines PAYMENT_FAILED and payable back to ELIGIBLE
    const p1Failed = await repo.findCommissionPayableById(tx, makerCtx.principal.tenantId, p1Id);
    expect(p1Failed?.state).toBe('ELIGIBLE');
    const linesB = await repo.listPayoutLines(tx, makerCtx.principal.tenantId, payoutB.id);
    expect(linesB[0]?.status).toBe('PAYMENT_FAILED');
  });

  it('TC-PAY-015 AES-256-GCM encryption and masking of payment reference', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker_enc_01',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.record_payment', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-enc-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker_enc_01',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-enc-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01JENC000000000000000000001';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01JENC00000000000000000001',
      connector_id: 'con_enc_01',
      share_rate: '0.700000',
      amount: '12500.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const payout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_enc_01',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });
    await service.approvePayoutRequest(tx, checkerCtx, payout.id, { decision: 'APPROVED' });

    const rawUtr = 'HDFCN26101389472';
    const paid = await service.recordPayoutPayment(tx, makerCtx, payout.id, {
      paymentRef: rawUtr,
      paidOn: new Date().toISOString(),
    });

    // Masked reference shown in response
    expect(paid.paymentRefMasked).toBe('******9472');
    // Raw reference or ciphertext must NEVER be exposed in response object
    expect((paid as any).paymentRefCiphertext).toBeUndefined();
    expect((paid as any).payment_ref_ciphertext).toBeUndefined();
    expect((paid as any).paymentRef).toBeUndefined();

    // Check encrypted ciphertext in repository persistence
    const saved = await repo.findPayoutRequestById(tx, makerCtx.principal.tenantId, payout.id);
    expect(saved?.payment_ref_ciphertext).toBeDefined();
    expect(saved?.payment_ref_ciphertext).toMatch(/^aes256gcm:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);

    // Decrypting recovers original plaintext
    const scope = { tenantId: makerCtx.principal.tenantId, payoutId: payout.id };
    const decrypted = decryptPaymentRef(saved!.payment_ref_ciphertext!, scope);
    expect(decrypted).toBe(rawUtr);

    // Tampering with ciphertext causes authentication failure
    const tampered = saved!.payment_ref_ciphertext!.slice(0, -2) + '00';
    expect(() => decryptPaymentRef(tampered, scope)).toThrow();

    // The ciphertext is bound to its tenant and payout: the same bytes read under another payout's scope fail.
    expect(() =>
      decryptPaymentRef(saved!.payment_ref_ciphertext!, {
        tenantId: makerCtx.principal.tenantId,
        payoutId: 'pyr_someone_else',
      }),
    ).toThrow();

    // A value that is not in the authenticated format is refused, never decoded as base64.
    expect(() => decryptPaymentRef(Buffer.from(rawUtr).toString('base64'), scope)).toThrow(
      /authenticated AES-256-GCM format/,
    );
  });

  it('TC-PAY-016 Bank file generation, formula injection protection, SHA-256 verification, and storage retrieval', async () => {
    const repo = new InMemoryFinanceRepository();
    const storage = new InMemoryFinancialStorage();
    // P3-04: a file is written only when every payee resolves to an approved bank account, so this case now supplies
    // one. Before that, the file it checked carried NOT_CONFIGURED and a hardcoded IFSC on every row — the formula
    // injection, checksum and tamper assertions below held over a file no bank could have paid from.
    const accounts = new FakeConnectorPayoutAccountPort();
    const service = new FinanceService({
      repository: repo,
      storage,
      connectorPayoutAccount: accounts,
    });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker_bf_01',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.record_payment', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-bf-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker_bf_01',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-bf-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    // Formula injection payload as connector ID
    const formulaPayload = '=cmd|"/C calc"!A0';
    // The payee resolves, so the file is written and the assertions below run against a real one. The injection
    // payload stays in the ConnectorId column, which is the column this case is about.
    accounts.set(formulaPayload, {
      accountHolderName: 'Formula Test Connector',
      accountNumber: '912010033445566',
      ifscCode: 'HDFC0001234',
    });
    const pId = 'cpay_01JBF000000000000000000001';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01JBF00000000000000000001',
      connector_id: formulaPayload,
      share_rate: '0.700000',
      amount: '50000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const payout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: formulaPayload,
      origin: 'FINANCE',
      payableIds: [pId as any],
    });
    await service.approvePayoutRequest(tx, checkerCtx, payout.id, { decision: 'APPROVED' });

    // Generate batch
    const batch = await service.createPayoutBatch(tx, makerCtx, {
      payoutIds: [payout.id as any],
    });
    expect(batch.status).toBe('GENERATED');
    expect(batch.fileObjectKey).toBe(`batches/${batch.id}.csv`);

    // Retrieve file buffer from storage
    const file = await service.getPayoutBatchBankFile(tx, makerCtx, batch.id);
    expect(file.filename).toBe(`batch-${batch.id}.csv`);
    expect(file.sha256).toBe(batch.fileSha256);

    // Verify CSV Content and Formula Injection Sanitization
    const csvContent = file.buffer.toString('utf8');
    // Ensure formula injection prefix '\'' was prepended
    expect(csvContent).toContain(`'=cmd|""/C calc""!A0`);

    // Verify SHA-256 matches actual byte buffer
    const realSha = crypto.createHash('sha256').update(file.buffer).digest('hex');
    expect(realSha).toBe(batch.fileSha256);

    // Tampering with stored file causes INTEGRITY_ERROR
    await storage.save(
      makerCtx.principal.tenantId,
      batch.fileObjectKey!,
      Buffer.from('TAMPERED_CSV', 'utf8'),
      'text/csv',
    );
    await expect(service.getPayoutBatchBankFile(tx, makerCtx, batch.id)).rejects.toThrowError(
      /checksum verification failed/,
    );
  });

  it('TC-PAY-017 Maker-checker Step-Up MFA assurance requirement on approval, payment, and file export', async () => {
    // 1. Approval requires Step-Up MFA
    const appWithoutMfa = createTestApp({
      auth: fakeAuth(
        testPrincipal({
          id: 'usr_approver_nomfa',
          grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
          authTime: null, // No recent MFA step-up
        }),
      ),
      deps: { txRunner: fakeTxRunner },
    });
    const resAppr = await request(appWithoutMfa)
      .post('/v1/payout-requests/prq_01J00000000000000000000001/approval')
      .send({ decision: 'APPROVED' });
    expect(resAppr.status).toBe(401);
    expect(resAppr.body.error.code).toBe('STEP_UP_REQUIRED');

    // 2. Payment recording requires Step-Up MFA
    const appPayWithoutMfa = createTestApp({
      auth: fakeAuth(
        testPrincipal({
          id: 'usr_payer_nomfa',
          grants: [{ code: 'payout.record_payment', scope: 'TENANT', branchIds: [] }],
          authTime: null,
        }),
      ),
      deps: { txRunner: fakeTxRunner },
    });
    const resPay = await request(appPayWithoutMfa)
      .post('/v1/payout-requests/prq_01J00000000000000000000001/payment')
      .send({ paymentRef: 'UTR12345678' });
    expect(resPay.status).toBe(401);
    expect(resPay.body.error.code).toBe('STEP_UP_REQUIRED');

    // 3. Bank file export requires Step-Up MFA
    const resFile = await request(appPayWithoutMfa).get(
      '/v1/payout-batches/pbt_01J00000000000000000000001/bank-file',
    );
    expect(resFile.status).toBe(401);
    expect(resFile.body.error.code).toBe('STEP_UP_REQUIRED');
  });

  it('TC-PAY-018 Failed payout retry linkage (retryOfPayoutId)', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker_retry_01',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.record_payment', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-retry-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker_retry_01',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-retry-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01JRETRY000000000000000001';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01JRETRY000000000000000001',
      connector_id: 'con_retry_01',
      share_rate: '0.700000',
      amount: '8000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const origPayout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_retry_01',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });

    // Cannot retry an unapproved or submitted payout
    await expect(
      service.createPayoutRequest(tx, makerCtx, {
        connectorId: 'con_retry_01',
        origin: 'FINANCE',
        payableIds: [pId as any],
        retryOfPayoutId: origPayout.id,
      }),
    ).rejects.toThrowError(/Only PAYMENT_FAILED payout requests can be retried/);

    await service.approvePayoutRequest(tx, checkerCtx, origPayout.id, { decision: 'APPROVED' });

    // Mark failed
    await service.recordPayoutFailure(tx, makerCtx, origPayout.id, {
      failureReason: 'Invalid Account Number',
    });

    // Now payable is back to ELIGIBLE
    const pAfterFail = await repo.findCommissionPayableById(tx, makerCtx.principal.tenantId, pId);
    expect(pAfterFail?.state).toBe('ELIGIBLE');

    // Successfully create retry payout
    const retryPayout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_retry_01',
      origin: 'FINANCE',
      payableIds: [pId as any],
      retryOfPayoutId: origPayout.id,
    });
    expect(retryPayout.status).toBe('SUBMITTED');
    expect(retryPayout.retryOfPayoutId).toBe(origPayout.id);
  });

  it('TC-PAY-019 Deterministic payable row locking and revalidation in approval', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker_lock_01',
        grants: [{ code: 'payout.request', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-lock-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker_lock_01',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-lock-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    // Create 3 payables with IDs out of order
    const pIds = ['cpay_01JZ', 'cpay_01JA', 'cpay_01JM'];
    for (const id of pIds) {
      await repo.insertCommissionPayable(tx, {
        id,
        tenant_id: makerCtx.principal.tenantId,
        calculation_id: `ccal_${id}`,
        connector_id: 'con_lock_01',
        share_rate: '0.700000',
        amount: '1000.00',
        currency: 'INR',
        state: 'ELIGIBLE',
        hold_reasons: null,
        eligibility_decision_id: null,
        lock_version: 0,
        created_at: new Date(),
        created_by: makerCtx.principal.id,
        updated_at: new Date(),
        updated_by: makerCtx.principal.id,
      });
    }

    // Verify lockCommissionPayablesAscending returns them sorted strictly ascending
    const locked = await repo.lockCommissionPayablesAscending(tx, makerCtx.principal.tenantId, pIds);
    expect(locked.map((x) => x.id)).toEqual(['cpay_01JA', 'cpay_01JM', 'cpay_01JZ']);

    const payout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_lock_01',
      origin: 'FINANCE',
      payableIds: pIds as any,
    });

    // Simulate concurrent dispute: one payable placed ON_HOLD
    const heldPayable = repo.payables.find((x) => x.id === 'cpay_01JM')!;
    heldPayable.state = 'ON_HOLD';

    // Approval must revalidate locked rows and fail with PAYABLE_ON_HOLD
    await expect(
      service.approvePayoutRequest(tx, checkerCtx, payout.id, { decision: 'APPROVED' }),
    ).rejects.toThrowError(/PAYABLE_ON_HOLD/);
  });

  it('TC-PAY-021 Domain outbox and audit events emission on payout transitions', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    const makerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_maker_evt_01',
        grants: [
          { code: 'payout.request', scope: 'TENANT', branchIds: [] },
          { code: 'payout.record_payment', scope: 'TENANT', branchIds: [] },
        ],
      }),
      correlationId: 'corr-evt-01',
      now: new Date(),
    };
    const checkerCtx: RequestContext = {
      principal: testPrincipal({
        id: 'usr_checker_evt_01',
        grants: [{ code: 'payout.approve', scope: 'TENANT', branchIds: [] }],
      }),
      correlationId: 'corr-evt-02',
      now: new Date(),
    };
    const tx = {} as Tx;

    const pId = 'cpay_01JEVT00000000000000000001';
    await repo.insertCommissionPayable(tx, {
      id: pId,
      tenant_id: makerCtx.principal.tenantId,
      calculation_id: 'ccal_01JEVT00000000000000000001',
      connector_id: 'con_evt_01',
      share_rate: '0.700000',
      amount: '3000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: makerCtx.principal.id,
      updated_at: new Date(),
      updated_by: makerCtx.principal.id,
    });

    const payout = await service.createPayoutRequest(tx, makerCtx, {
      connectorId: 'con_evt_01',
      origin: 'FINANCE',
      payableIds: [pId as any],
    });
    expect(repo.outboxEvents.some((e) => e.eventType === 'payout.created')).toBe(true);

    await service.approvePayoutRequest(tx, checkerCtx, payout.id, { decision: 'APPROVED' });
    expect(repo.outboxEvents.some((e) => e.eventType === 'payout.approved')).toBe(true);

    await service.recordPayoutPayment(tx, makerCtx, payout.id, {
      paymentRef: 'HDFCN26101389888',
      paidOn: new Date().toISOString(),
    });
    expect(repo.outboxEvents.some((e) => e.eventType === 'payout.paid')).toBe(true);

    // Ensure raw UTR is NEVER present in event payload
    const paidEvt = repo.outboxEvents.find((e) => e.eventType === 'payout.paid');
    expect(JSON.stringify(paidEvt)).not.toContain('HDFCN26101389888');
    expect(paidEvt?.payload?.paymentRefMasked).toBe('******9888');
  });
});
