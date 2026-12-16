// apps/api/test/clawback-subscriber.spec.ts — owner: Devyani — P2-02 automatic clawback on a cancelled sanction.
//
// Like the commission subscriber, these build their context with the real relayContext rather than a convenient
// fake: the relay's principal holds no grants, so a subscriber that calls a permission-gated method is refused,
// retried five times and parked — silently, for every cancellation.
//
// The rule this file guards above all: automation proposes, a person approves. SOD-07 exists because money going
// back out needs a second pair of eyes, and an automated approval would be the hole that rule was cut to close.
import type { ApiDeps } from '../src/modules/types';
import type { DomainEventEnvelope, RequestContext, Tx, TxRunner } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  clawbackAutoContext,
  createClawbackSubscriber,
  type CancelledPayoutCandidateRow,
  type ClawbackCandidateRow,
} from '../src/modules/finance/clawback-subscriber';
import { relayContext } from '../src/modules/platform/outbox-relay';
import { InMemoryFinanceRepository } from './finance-test-repo';

const TENANT = 'ten_01J00000000000000000000001';
const CASE = 'lcs_01J00000000000000000000001';
const CALC = 'ccal_01J00000000000000000000001';

const fakeTxRunner: TxRunner = { withTenantTx: async (_ctx, fn) => fn({} as Tx) };
const realRelayCtx = (): RequestContext =>
  relayContext(TENANT, 'corr-1', new Date('2026-12-03T09:00:00.000Z'));

const candidate = (over: Partial<ClawbackCandidateRow> = {}): ClawbackCandidateRow => ({
  id: CALC,
  gross_amount: '12500.00',
  event_date: new Date(2026, 10, 20),
  window_days: 90,
  payable_id: null,
  payable_state: null,
  ...over,
});

const cancelled = (over: Record<string, unknown> = {}): DomainEventEnvelope =>
  ({
    id: 'evt_01J00000000000000000000001',
    type: 'lender_case.state_changed',
    version: 1,
    tenantId: TENANT,
    occurredAt: '2026-12-03T00:00:00.000Z',
    correlationId: 'corr-1',
    causationId: null,
    chainDepth: 0,
    subject: { type: 'LENDER_CASE', id: CASE },
    data: { lenderCaseId: CASE, fromStatus: 'SANCTIONED', toStatus: 'SANCTION_CANCELLED', ...over },
  }) as unknown as DomainEventEnvelope;

function build(found: ClawbackCandidateRow[] = [candidate()], onPayout: CancelledPayoutCandidateRow[] = []) {
  const repo = new InMemoryFinanceRepository();
  const deps = { txRunner: fakeTxRunner } as unknown as ApiDeps;
  const asked: string[] = [];
  const subscriber = createClawbackSubscriber(
    deps,
    repo,
    async (_tx, _tenant, lenderCaseId) => {
      asked.push(lenderCaseId);
      return found;
    },
    async (_tx, _tenant, trancheId) => {
      asked.push(trancheId);
      return onPayout;
    },
  );
  return { repo, subscriber, asked };
}

describe('P2-02 automatic clawback on a cancelled sanction', () => {
  it('TEST-REC-240 the service identity can propose a reversal and cannot approve one', () => {
    // The premise of the whole file. If anyone later adds adjustment.approve here, this fails and points at why.
    const grants = clawbackAutoContext(realRelayCtx()).principal.grants.map((g) => g.code);
    expect(grants).toEqual(['adjustment.create']);
    expect(grants).not.toContain('adjustment.approve');
  });

  it('TEST-REC-241 the relay context itself holds no grants, which is why the identity is minted', () => {
    expect(relayContext(TENANT, 'corr-1', new Date()).principal.grants).toEqual([]);
  });

  it('TEST-REC-242 a cancelled sanction proposes a clawback, left PENDING for a person', async () => {
    const { repo, subscriber } = build();
    await subscriber(realRelayCtx(), cancelled());

    expect(repo.adjustments).toHaveLength(1);
    expect(repo.adjustments[0]).toMatchObject({
      adjustment_type: 'CLAWBACK',
      calculation_id: CALC,
      amount: '12500.00',
      status: 'PENDING',
    });
    expect(repo.adjustments[0]!.reason).toMatch(/90-day clawback window/);
  });

  it('TEST-REC-243 no other status proposes anything, and CLOSED least of all', async () => {
    // CLOSED is also how a loan that ran its full term ends. Treating it as a reversal would take back commission
    // the DSA had properly earned. A genuine foreclosure arrives as a negative line on the lender's statement.
    for (const toStatus of ['CLOSED', 'DISBURSED', 'SANCTIONED', 'WITHDRAWN', 'REJECTED']) {
      const { repo, subscriber } = build();
      await subscriber(realRelayCtx(), cancelled({ toStatus }));
      expect(repo.adjustments, `${toStatus} must not propose a clawback`).toHaveLength(0);
    }
  });

  it('TEST-REC-244 events of other types are ignored', async () => {
    const { repo, subscriber, asked } = build();
    await subscriber(realRelayCtx(), {
      ...cancelled(),
      type: 'disbursement.verified',
    } as unknown as DomainEventEnvelope);
    expect(repo.adjustments).toHaveLength(0);
    expect(asked).toHaveLength(0);
  });

  it('TEST-REC-245 an event with no case id is ignored rather than throwing', async () => {
    // A subscriber that throws is retried five times and then parked. A malformed event is not worth that.
    const { repo, subscriber } = build();
    await expect(subscriber(realRelayCtx(), cancelled({ lenderCaseId: null }))).resolves.toBeUndefined();
    expect(repo.adjustments).toHaveLength(0);
  });

  it('TEST-REC-246 every calculation on the case is proposed, each on its own', async () => {
    const { repo, subscriber } = build([
      candidate(),
      candidate({ id: 'ccal_02', gross_amount: '4000.00', window_days: 60 }),
    ]);
    await subscriber(realRelayCtx(), cancelled());

    expect(repo.adjustments.map((a) => a.calculation_id)).toEqual([CALC, 'ccal_02']);
    expect(repo.adjustments[1]!.reason).toMatch(/60-day clawback window/);
  });

  it('TEST-REC-247 a case outside its window, or already clawed back, proposes nothing', async () => {
    // Both are decided by the query, which returns no candidate; the subscriber must then do nothing at all.
    const { repo, subscriber } = build([]);
    await subscriber(realRelayCtx(), cancelled());
    expect(repo.adjustments).toHaveLength(0);
  });
});

describe('P2-02 reversal proposed for a cancelled payout', () => {
  const TRANCHE = 'trn_01J00000000000000000000001';
  const PAYABLE = 'cpay_01J00000000000000000000001';
  const voided = (data: Record<string, unknown> = { trancheId: TRANCHE }): DomainEventEnvelope =>
    ({ ...cancelled(), type: 'disbursement.voided', data }) as unknown as DomainEventEnvelope;
  const booked = (payableState: string | null): CancelledPayoutCandidateRow => ({
    id: CALC,
    gross_amount: '12500.00',
    payable_id: payableState ? PAYABLE : null,
    payable_state: payableState,
  });

  it('TEST-REC-248 proposes taking back the commission, PENDING, and holds an unpaid partner share', async () => {
    const { repo, subscriber, asked } = build([], [booked('ELIGIBLE')]);
    await subscriber(realRelayCtx(), voided());

    expect(asked).toEqual([TRANCHE]);
    expect(repo.adjustments).toHaveLength(1);
    expect(repo.adjustments[0]).toMatchObject({
      adjustment_type: 'CLAWBACK',
      calculation_id: CALC,
      payable_id: PAYABLE,
      amount: '12500.00',
      status: 'PENDING',
      evidence_ref: `disbursement_tranche:${TRANCHE}`,
    });
  });

  it('TEST-REC-249 leaves a partner share already in a payout or paid as it is, and says so', async () => {
    for (const state of ['IN_PAYOUT', 'APPROVED', 'PAID']) {
      const { repo, subscriber } = build([], [booked(state)]);
      await subscriber(realRelayCtx(), voided());
      expect(repo.adjustments[0]!.payable_id, state).toBeNull();
      expect(repo.adjustments[0]!.reason, state).toMatch(/already in a payout or paid/);
    }
  });

  it('TEST-REC-250 proposes the commission alone when there is no partner share', async () => {
    const { repo, subscriber } = build([], [booked(null)]);
    await subscriber(realRelayCtx(), voided());
    expect(repo.adjustments[0]).toMatchObject({ payable_id: null, calculation_id: CALC });
    expect(repo.adjustments[0]!.reason).toBe(
      'Payout cancelled, so the commission booked on it was not earned.',
    );
  });

  it('TEST-REC-251 proposes nothing when no commission was booked, or the event names no payout', async () => {
    const none = build([], []);
    await none.subscriber(realRelayCtx(), voided());
    expect(none.repo.adjustments).toHaveLength(0);

    const nameless = build([], [booked('ELIGIBLE')]);
    await expect(nameless.subscriber(realRelayCtx(), voided({}))).resolves.toBeUndefined();
    expect(nameless.repo.adjustments).toHaveLength(0);
  });
});

describe('P2-02 an approval cancelled on the loan approvals screen', () => {
  const fromScreen = (data: Record<string, unknown> = { lenderCaseId: CASE }): DomainEventEnvelope =>
    ({ ...cancelled(), type: 'sanction.cancelled', data }) as unknown as DomainEventEnvelope;

  it('TEST-REC-252 proposes the reversal and holds an unpaid partner share', async () => {
    const { repo, subscriber, asked } = build([
      candidate({ payable_id: 'cpay_01J00000000000000000000001', payable_state: 'ELIGIBLE' }),
    ]);
    await subscriber(realRelayCtx(), fromScreen());

    expect(asked).toEqual([CASE]);
    expect(repo.adjustments[0]).toMatchObject({
      calculation_id: CALC,
      payable_id: 'cpay_01J00000000000000000000001',
      status: 'PENDING',
    });
    expect(repo.adjustments[0]!.reason).toMatch(/90-day clawback window/);
  });

  it('TEST-REC-253 leaves a paid partner share as it is, and says so', async () => {
    const { repo, subscriber } = build([candidate({ payable_id: 'cpay_02', payable_state: 'PAID' })]);
    await subscriber(realRelayCtx(), fromScreen());

    expect(repo.adjustments[0]!.payable_id).toBeNull();
    expect(repo.adjustments[0]!.reason).toMatch(/already in a payout or paid/);
  });
});
