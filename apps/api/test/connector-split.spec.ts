// apps/api/test/connector-split.spec.ts — owner: Bhushan — P2-03 commission split between the DSA and a connector, at the service level.
// A connector is paid its own share of the lender's commission and the DSA keeps the rest. An in-memory repository and a fake share
// port stand in for the database; the database and the routes are in connector-split.int.spec.ts.
import type { ConnectorSharePort, DomainEventEnvelope, RequestContext, Tx, TxRunner } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { createCommissionSubscriber } from '../src/modules/finance/commission-subscriber';
import { FinanceService } from '../src/modules/finance/finance-service';
import type { CommissionPlanRow } from '../src/modules/finance/repository';
import { relayContext } from '../src/modules/platform/outbox-relay';
import type { ApiDeps } from '../src/modules/types';
import { InMemoryFinanceRepository } from './finance-test-repo';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01J00000000000000000000001';
const LENDER = 'lnd_01J00000000000000000000001';
const tx = {} as Tx;

const ctx = (): RequestContext => ({
  principal: testPrincipal({
    tenantId: TENANT,
    grants: [{ code: 'commission.calculate', scope: 'TENANT', branchIds: [] }],
  }),
  correlationId: 'corr-split',
  now: new Date('2026-11-30T00:00:00.000Z'),
});

const plan = (): CommissionPlanRow => ({
  id: 'cpl_01J00000000000000000000001',
  tenant_id: TENANT,
  lender_id: LENDER,
  qualifying_event: 'DISBURSEMENT',
  basis: 'DISBURSED_AMOUNT',
  rounding_mode: 'ROUND_HALF_UP',
  clawback_window_days: 90,
  rule_set_id: null,
  tax_treatment: 'FORWARD_CHARGE',
  gst_rate_bps: 1800,
  tds_rate_bps: 200,
  status: 'ACTIVE',
  lock_version: 0,
  created_at: new Date('2026-10-01T00:00:00.000Z'),
  created_by: 'usr_seed',
  updated_at: new Date('2026-10-01T00:00:00.000Z'),
  updated_by: 'usr_seed',
});

/** Each connector's configured share; a connector not listed has none. */
const shares = (rates: Record<string, number>): ConnectorSharePort => ({
  async getShareRate(_tx, _ctx, connectorId) {
    return rates[connectorId] ?? null;
  },
});

function setup(rates: Record<string, number> = { con_rao: 0.6 }) {
  const repo = new InMemoryFinanceRepository();
  repo.plans.push(plan());
  return { repo, service: new FinanceService({ repository: repo, connectorShare: shares(rates) }) };
}

// 1,000,000.00 at a 1.00% custom rate is a commission of 10,000.00.
const input = (over: Record<string, unknown> = {}) => ({
  lenderId: LENDER,
  trancheId: `trn_${Math.random().toString(36).slice(2, 10)}`,
  eventDate: '2026-11-30',
  currency: 'INR' as const,
  basisAmount: '1000000.00',
  customRate: 0.01,
  ...over,
});

describe('P2-03 commission split between the DSA and a connector', () => {
  it('TEST-P203-01 a connector with a 60% share is paid 6,000.00 of a 10,000.00 commission; the DSA keeps 4,000.00', async () => {
    const { service, repo } = setup();
    const res = await service.calculateCommission(tx, ctx(), input({ connectorId: 'con_rao' }));

    expect(res.calculation.grossAmount).toBe('10000.00');
    expect(res.payable).toMatchObject({ connectorId: 'con_rao', amount: '6000.00', shareRate: '0.600000' });
    expect(repo.payables).toHaveLength(1);
    const paid = repo.payables.reduce((a, p) => a + Math.round(Number(p.amount) * 100), 0);
    expect(10_000_00 - paid).toBe(4_000_00); // what the DSA keeps
  });

  it('TEST-P203-02 a connector with no configured share keeps the standard 70%', async () => {
    const { service } = setup({});
    const res = await service.calculateCommission(tx, ctx(), input({ connectorId: 'con_solo' }));
    expect(res.payable).toMatchObject({ amount: '7000.00', shareRate: '0.700000' });
  });

  it('TEST-P203-03 a share given on the request (a manual correction) wins over the configured one', async () => {
    const { service } = setup();
    const res = await service.calculateCommission(
      tx,
      ctx(),
      input({ connectorId: 'con_rao', connectorShareRate: 0.5 }),
    );
    expect(res.payable).toMatchObject({ amount: '5000.00', shareRate: '0.500000' });
  });

  it('TEST-P203-04 without the share port the standard share still applies (a calculation never fails on it)', async () => {
    const repo = new InMemoryFinanceRepository();
    repo.plans.push(plan());
    const service = new FinanceService({ repository: repo });
    const res = await service.calculateCommission(tx, ctx(), input({ connectorId: 'con_rao' }));
    expect(res.payable?.amount).toBe('7000.00');
  });

  it('TEST-P203-05 rounding to the paise: the payable never exceeds the commission and the rest stays with the DSA', async () => {
    const { service, repo } = setup();
    // 333,333.33 at 1.00% is 3,333.33; 60% of it is 1,999.998, which rounds to 2,000.00.
    const res = await service.calculateCommission(
      tx,
      ctx(),
      input({ connectorId: 'con_rao', basisAmount: '333333.33' }),
    );
    expect(res.calculation.grossAmount).toBe('3333.33');
    expect(res.payable?.amount).toBe('2000.00');
    const paid = repo.payables.reduce((a, p) => a + Math.round(Number(p.amount) * 100), 0);
    expect(paid).toBeLessThanOrEqual(333_333);
  });

  it('TEST-P203-06 no connector means no payable: the DSA keeps the whole commission', async () => {
    const { service, repo } = setup();
    const res = await service.calculateCommission(tx, ctx(), input());
    expect(res.payable).toBeNull();
    expect(repo.payables).toHaveLength(0);
  });
});

describe('P2-03 automatic commission pays the connector behind the lead', () => {
  const event = (connectorId: string | null): DomainEventEnvelope =>
    ({
      id: 'evt_01J00000000000000000000001',
      type: 'disbursement.verified',
      version: 1,
      tenantId: TENANT,
      occurredAt: '2026-11-30T00:00:00.000Z',
      correlationId: 'corr-auto',
      causationId: null,
      chainDepth: 0,
      subject: { type: 'disbursement_tranche', id: 'trn_01J00000000000000000000009' },
      data: {
        trancheId: 'trn_01J00000000000000000000009',
        basisAmount: '1000000.00',
        currency: 'INR',
        verifiedAt: '2026-11-30T09:00:00.000Z',
        lenderId: LENDER,
        applicationId: 'app_01J00000000000000000000001',
        productCategory: 'PL',
        connectorId,
      },
    }) as DomainEventEnvelope;

  function auto() {
    const repo = new InMemoryFinanceRepository();
    repo.plans.push(plan());
    // 1,000,000.00 at 1.00% (a 100 bps slab) is a commission of 10,000.00.
    repo.slabs.push({
      id: 'cslb_01J00000000000000000000001',
      tenant_id: TENANT,
      plan_id: 'cpl_01J00000000000000000000001',
      product_category: 'PL',
      volume_from: '0',
      volume_to: null,
      rate_bps: 100,
      flat_amount: null,
      effective_from: new Date('2026-01-01T00:00:00.000Z'),
      effective_to: null,
      lock_version: 0,
      created_at: new Date('2026-10-01T00:00:00.000Z'),
      created_by: 'usr_seed',
      updated_at: new Date('2026-10-01T00:00:00.000Z'),
      updated_by: 'usr_seed',
    });
    const txRunner: TxRunner = { withTenantTx: async (_ctx, fn) => fn({} as Tx) };
    const deps = { txRunner, connectorSharePort: shares({ con_rao: 0.6 }) } as unknown as ApiDeps;
    return { repo, subscriber: createCommissionSubscriber(deps, repo) };
  }
  const relay = () => relayContext(TENANT, 'corr-auto', new Date('2026-11-30T09:00:00.000Z'));

  it('TEST-P203-07 a verified tranche on a partner’s lead pays the partner their share without anyone calling calculate', async () => {
    const { repo, subscriber } = auto();
    await subscriber(relay(), event('con_rao'));
    expect(repo.calculations).toHaveLength(1);
    expect(repo.payables.map((p) => [p.connector_id, p.amount])).toEqual([['con_rao', '6000.00']]);
  });

  it('TEST-P203-08 an organic lead (no connector) creates the calculation and no payable; a redelivery adds nothing', async () => {
    const { repo, subscriber } = auto();
    await subscriber(relay(), event(null));
    await subscriber(relay(), event(null));
    expect(repo.calculations).toHaveLength(1);
    expect(repo.payables).toHaveLength(0);
  });
});
