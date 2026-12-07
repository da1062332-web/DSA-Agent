// apps/api/test/lender-fees.spec.ts — owner: Devyani — P4-09 lender fee tracking (migration 0143).
// The rules worth pinning here are the ones a screen cannot show you: what a dated status does without its date,
// what a stale If-Match does, which day a fee counts as overdue on, and that the lender's receipt reference never
// reaches an audit payload.
import {
  AppError,
  type AuditEventInput,
  type PermissionCode,
  type RequestContext,
  type Tx,
  type TxRunner,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { InMemoryLenderFeeRepository } from '../src/modules/origination/lender-cases/fees-repository';
import { LenderFeeService } from '../src/modules/origination/lender-cases/fees-service';
import type { LenderFeeRow } from '../src/modules/origination/lender-cases/fees-types';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01J00000000000000000000001';
const OTHER_TENANT = 'ten_01J00000000000000000000002';
const CASE = 'lcs_01J00000000000000000000001';
const OTHER_CASE = 'lcs_01J00000000000000000000002';
const tx = {} as Tx;
const fakeTxRunner: TxRunner = { withTenantTx: async (_ctx, fn) => fn(tx) };

/** Fixed, so "overdue" means the same thing on every run. */
const NOW = new Date('2026-12-10T09:00:00.000Z');

const ctx = (over: { grants?: PermissionCode[]; tenantId?: string; now?: Date } = {}): RequestContext => ({
  principal: testPrincipal({
    tenantId: over.tenantId ?? TENANT,
    grants: (over.grants ?? ['lender_case.update_status']).map((code) => ({
      code,
      scope: 'TENANT' as const,
      branchIds: [],
    })),
  }),
  correlationId: 'corr-lender-fees',
  now: over.now ?? NOW,
});

function build() {
  const repo = new InMemoryLenderFeeRepository();
  repo.addCase(TENANT, CASE);
  repo.addCase(TENANT, OTHER_CASE);
  const scheduled: string[] = [];
  // Captures what would have been written to audit_event, so a test can hold the action names to the column's
  // CHECK. The service treats the port as optional, so without this every audit call is silently a no-op.
  const audited: AuditEventInput[] = [];
  const service = new LenderFeeService({
    repository: repo,
    txRunner: fakeTxRunner,
    audit: {
      record: async (_tx, _ctx, e) => {
        audited.push(e);
        return 'aud_01J00000000000000000000001';
      },
    },
    scheduleSweep: async (_tx, tenantId) => {
      scheduled.push(tenantId);
      return true;
    },
  });
  return { repo, service, scheduled, audited };
}

const money = (amount: string, currency = 'INR') => ({ amount, currency });

/** A row placed straight into the repository, for the cases that need a fee older than today. */
function seed(repo: InMemoryLenderFeeRepository, over: Partial<LenderFeeRow> = {}): LenderFeeRow {
  const row: LenderFeeRow = {
    id: 'lfee_01J00000000000000000000009',
    tenant_id: TENANT,
    lender_case_id: CASE,
    fee_type: 'IMD',
    amount: '2500.00',
    mode: null,
    receipt_ref: null,
    paid_on: null,
    status: 'EXPECTED',
    notes: null,
    lock_version: 0,
    created_at: NOW,
    created_by: 'usr_seed',
    updated_at: NOW,
    updated_by: 'usr_seed',
    ...over,
  };
  repo.fees.set(row.id, row);
  return row;
}

describe('P4-09 lender fee tracking', () => {
  it('TEST-LFEE-001 a new fee starts EXPECTED, carries no date, and books the reminder sweep', async () => {
    const { service, scheduled } = build();

    const created = await service.createFee(ctx(), CASE, {
      feeType: 'LOGIN',
      amount: money('2500.00'),
      status: 'EXPECTED',
    });

    expect(created.status).toBe('EXPECTED');
    expect(created.paidOn).toBeNull();
    expect(created.amount).toEqual({ amount: '2500.00', currency: 'INR' });
    expect(created.lockVersion).toBe(0);
    // Recorded today, so it is not yet overdue: the window has to pass first.
    expect(created.overdue).toBe(false);
    expect(created.recordedOn).toBe('2026-12-10');
    expect(scheduled).toEqual([TENANT]);
  });

  it('TEST-LFEE-002 a PAID fee without its date is refused, never dated with today', async () => {
    const { service } = build();
    // Filling the date in would put a wrong fact in a record a lender later disputes: a fee is very often entered
    // days after the borrower paid it.
    await expect(
      service.createFee(ctx(), CASE, { feeType: 'IMD', amount: money('1000.00'), status: 'PAID' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('TEST-LFEE-003 an EXPECTED fee may not carry a payment date', async () => {
    const { service } = build();
    await expect(
      service.createFee(ctx(), CASE, {
        feeType: 'IMD',
        amount: money('1000.00'),
        status: 'EXPECTED',
        paidOn: '2026-12-01',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('TEST-LFEE-004 an unknown lender case is 404, so an id cannot be probed', async () => {
    const { service } = build();
    await expect(
      service.createFee(ctx(), 'lcs_01J0000000000000000000000X', {
        feeType: 'IMD',
        amount: money('100.00'),
        status: 'EXPECTED',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it("TEST-LFEE-005 another tenant's lender case is 404, not 403", async () => {
    const { service, repo } = build();
    repo.addCase(OTHER_TENANT, 'lcs_01J00000000000000000000077');
    await expect(
      service.createFee(ctx(), 'lcs_01J00000000000000000000077', {
        feeType: 'IMD',
        amount: money('100.00'),
        status: 'EXPECTED',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('TEST-LFEE-006 an amount in any currency but rupees is refused', async () => {
    const { service } = build();
    // The column has no currency, so storing one would record a wrong number.
    await expect(
      service.createFee(ctx(), CASE, {
        feeType: 'IMD',
        amount: money('100.00', 'USD'),
        status: 'EXPECTED',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('TEST-LFEE-007 recording a fee needs lender_case.update_status', async () => {
    const { service } = build();
    await expect(
      service.createFee(ctx({ grants: ['lender_case.read'] }), CASE, {
        feeType: 'IMD',
        amount: money('100.00'),
        status: 'EXPECTED',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('TEST-LFEE-008 reading the fees needs only lender_case.read', async () => {
    const { service, repo } = build();
    seed(repo);
    const list = await service.listFees(ctx({ grants: ['lender_case.read'] }), CASE);
    expect(list.data).toHaveLength(1);
  });

  it('TEST-LFEE-009 reading without either permission is 403', async () => {
    const { service } = build();
    await expect(service.listFees(ctx({ grants: ['application.read'] }), CASE)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('TEST-LFEE-010 the list carries only the fees of the case asked for', async () => {
    const { service, repo } = build();
    seed(repo, { id: 'lfee_01J00000000000000000000001', lender_case_id: CASE });
    seed(repo, { id: 'lfee_01J00000000000000000000002', lender_case_id: OTHER_CASE });

    const list = await service.listFees(ctx(), CASE);
    expect(list.data.map((f) => f.id)).toEqual(['lfee_01J00000000000000000000001']);
  });

  it('TEST-LFEE-011 a stale If-Match is a version conflict, not a silent overwrite', async () => {
    const { service, repo } = build();
    const row = seed(repo, { lock_version: 3 });
    await expect(service.updateFee(ctx(), CASE, row.id, { status: 'WAIVED' }, 2)).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
    });
  });

  it('TEST-LFEE-012 a fee that hangs off another case is 404 on this case path', async () => {
    const { service, repo } = build();
    const row = seed(repo, { lender_case_id: OTHER_CASE });
    // The route names the case; answering anything but 404 would tell the caller about an id it was not given.
    await expect(service.updateFee(ctx(), CASE, row.id, { status: 'WAIVED' }, 0)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('TEST-LFEE-013 marking a fee paid moves it and keeps the date it actually moved on', async () => {
    const { service, repo } = build();
    const row = seed(repo);

    const saved = await service.updateFee(
      ctx(),
      CASE,
      row.id,
      { status: 'PAID', paidOn: '2026-12-08', mode: 'CHEQUE', receiptRef: 'HDFC/IMD/2026/8842' },
      0,
    );

    expect(saved.status).toBe('PAID');
    expect(saved.paidOn).toBe('2026-12-08');
    expect(saved.mode).toBe('CHEQUE');
    expect(saved.receiptRef).toBe('HDFC/IMD/2026/8842');
    expect(saved.lockVersion).toBe(1);
    // A paid fee is no longer chased.
    expect(saved.overdue).toBe(false);
  });

  it('TEST-LFEE-014 an omitted field is left alone and an explicit null clears it', async () => {
    const { service, repo } = build();
    const row = seed(repo, { mode: 'ONLINE', receipt_ref: 'HDFC/REF/1' });

    const kept = await service.updateFee(ctx(), CASE, row.id, { status: 'EXPECTED' }, 0);
    expect(kept.mode).toBe('ONLINE');
    expect(kept.receiptRef).toBe('HDFC/REF/1');

    const cleared = await service.updateFee(ctx(), CASE, row.id, { mode: null, receiptRef: null }, 1);
    expect(cleared.mode).toBeNull();
    expect(cleared.receiptRef).toBeNull();
  });

  it('TEST-LFEE-015 a paid fee becomes REFUNDED and keeps its date, because the money did move', async () => {
    const { service, repo } = build();
    const row = seed(repo, { status: 'PAID', paid_on: new Date(2026, 11, 8) });

    const saved = await service.updateFee(ctx(), CASE, row.id, { status: 'REFUNDED' }, 0);
    expect(saved.status).toBe('REFUNDED');
    expect(saved.paidOn).toBe('2026-12-08');
  });

  it('TEST-LFEE-016 a paid fee cannot be WAIVED while it keeps its date', async () => {
    const { service, repo } = build();
    const row = seed(repo, { status: 'PAID', paid_on: new Date(2026, 11, 8) });
    // WAIVED is for a fee that was never paid. Money that moved and came back is REFUNDED, which is what the rule
    // pushes the user towards rather than letting a paid fee quietly lose its date.
    await expect(service.updateFee(ctx(), CASE, row.id, { status: 'WAIVED' }, 0)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('TEST-LFEE-017 a fee moved back to EXPECTED is chased again', async () => {
    const { service, repo, scheduled } = build();
    const row = seed(repo, { status: 'PAID', paid_on: new Date(2026, 11, 8) });

    await service.updateFee(ctx(), CASE, row.id, { status: 'EXPECTED', paidOn: null }, 0);
    expect(scheduled).toEqual([TENANT]);
  });

  it('TEST-LFEE-018 every audit action matches the audit_event.action CHECK', async () => {
    const { service, repo, audited } = build();
    const row = seed(repo);
    await service.createFee(ctx(), CASE, { feeType: 'IMD', amount: money('100.00'), status: 'EXPECTED' });
    await service.updateFee(ctx(), CASE, row.id, { status: 'WAIVED' }, 0);

    // Migration 0002: ^[a-z_]+\.[a-z_]+$ — one dot, lower case and underscores only. A second dot is rejected with
    // 23514 and surfaces as a 422, which is what cost a full manual pass on P4-10.
    expect(audited.length).toBeGreaterThanOrEqual(2);
    for (const event of audited) {
      expect(event.action).toMatch(/^[a-z_]+\.[a-z_]+$/);
    }
    expect(audited.map((e) => e.action)).toContain('lender_fee.created');
    expect(audited.map((e) => e.action)).toContain('lender_fee.updated');
  });

  it("TEST-LFEE-019 the lender's receipt reference never reaches an audit payload", async () => {
    const { service, audited } = build();
    await service.createFee(ctx(), CASE, {
      feeType: 'IMD',
      amount: money('2500.00'),
      status: 'PAID',
      paidOn: '2026-12-08',
      receiptRef: 'HDFC/IMD/2026/8842',
    });

    // An audit payload is the one place an S3-shaped string would be copied without passing the validator again,
    // so only whether a reference exists is recorded.
    const serialised = JSON.stringify(audited);
    expect(serialised).not.toContain('HDFC/IMD/2026/8842');
    expect(serialised).toContain('hasReceiptRef');
  });

  it('TEST-LFEE-020 a fee is overdue only once the reminder window has passed', async () => {
    const { service, repo } = build();
    // Three days old on 10 Dec: recorded 7 Dec, chased from 10 Dec, so not yet late.
    seed(repo, { id: 'lfee_01J00000000000000000000003', created_at: new Date(2026, 11, 7) });
    // Four days old: chased from 9 Dec, which has passed.
    seed(repo, { id: 'lfee_01J00000000000000000000004', created_at: new Date(2026, 11, 6) });

    const list = await service.listFees(ctx(), CASE);
    const byId = new Map(list.data.map((f) => [f.id, f.overdue]));
    expect(byId.get('lfee_01J00000000000000000000003')).toBe(false);
    expect(byId.get('lfee_01J00000000000000000000004')).toBe(true);
  });

  it('TEST-LFEE-021 a fee recorded as already settled books no reminder', async () => {
    const { service, scheduled } = build();
    await service.createFee(ctx(), CASE, {
      feeType: 'PROCESSING',
      amount: money('500.00'),
      status: 'WAIVED',
    });
    // Nothing to chase, so the tenant gets no job on account of this row.
    expect(scheduled).toEqual([]);
  });

  it('TEST-LFEE-022 the whole list is judged against one day', async () => {
    const { service, repo } = build();
    seed(repo, { id: 'lfee_01J0000000000000000000000A', created_at: new Date(2026, 11, 6) });
    seed(repo, { id: 'lfee_01J0000000000000000000000B', created_at: new Date(2026, 11, 6) });

    const list = await service.listFees(ctx(), CASE);
    // Two rows of the same age cannot disagree, which is what a clock read per row would allow.
    expect(list.data.map((f) => f.overdue)).toEqual([true, true]);
    expect(new Set(list.data.map((f) => f.recordedOn)).size).toBe(1);
  });

  it('TEST-LFEE-023 nothing in this service accepts a payment', async () => {
    // The RBI rule as a test: the public surface records a fee and never moves money. If a method with a
    // payment-shaped name ever appears, this fails and somebody has to justify it.
    const methods = Object.getOwnPropertyNames(LenderFeeService.prototype);
    for (const name of methods) {
      expect(name).not.toMatch(/pay(ment)?$|collect|charge|settlePayment|gateway|remit/i);
    }
    expect(methods).toContain('createFee');
    expect(methods).toContain('updateFee');
    expect(methods).toContain('listFees');
  });

  it('TEST-LFEE-024 AppError is what the service throws, so the envelope and status come from ERROR_HTTP_STATUS', async () => {
    const { service } = build();
    const err = await service
      .createFee(ctx({ grants: ['lender_case.read'] }), CASE, {
        feeType: 'IMD',
        amount: money('1.00'),
        status: 'EXPECTED',
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
  });
});
