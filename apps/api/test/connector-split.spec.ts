// apps/api/test/connector-split.spec.ts — owner: Bhushan — P2-03 sub-DSA chain with split commission, at the service level.
// An in-memory repository and a fake hierarchy port stand in for the database; the database rules are in connector-split.int.spec.ts.
import type {
  ConnectorChainLink,
  ConnectorHierarchyPort,
  DomainEventEnvelope,
  RequestContext,
  Tx,
  TxRunner,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { createCommissionSubscriber } from '../src/modules/finance/commission-subscriber';
import { FinanceService } from '../src/modules/finance/finance-service';
import { relayContext } from '../src/modules/platform/outbox-relay';
import type { ApiDeps } from '../src/modules/types';
import type { CommissionPlanRow } from '../src/modules/finance/repository';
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

/** Mehta (no parent) has sub-agent Rao: Rao keeps 60% of his own leads, Mehta earns a 10% override on them. */
const RAO: ConnectorChainLink = { connectorId: 'con_rao', shareRate: 0.6, overrideRate: 0.1 };
const MEHTA: ConnectorChainLink = { connectorId: 'con_mehta', shareRate: null, overrideRate: null };
const hierarchy = (chains: Record<string, ConnectorChainLink[]>): ConnectorHierarchyPort => ({
  async commissionChain(_tx, _ctx, connectorId) {
    return chains[connectorId] ?? [];
  },
});

function setup(chains: Record<string, ConnectorChainLink[]> = { con_rao: [RAO, MEHTA], con_mehta: [MEHTA] }) {
  const repo = new InMemoryFinanceRepository();
  repo.plans.push(plan());
  return { repo, service: new FinanceService({ repository: repo, connectorHierarchy: hierarchy(chains) }) };
}

// 1,000,000.00 at a 1.00% custom rate is a commission of 10,000.00, the spec's example.
const input = (over: Record<string, unknown> = {}) => ({
  lenderId: LENDER,
  trancheId: `trn_${Math.random().toString(36).slice(2, 10)}`,
  eventDate: '2026-11-30',
  currency: 'INR' as const,
  basisAmount: '1000000.00',
  customRate: 0.01,
  ...over,
});

describe('P2-03 sub-DSA chain with split commission', () => {
  it('TEST-P203-01 commission 10,000.00 on Rao’s lead: Rao 6,000.00, Mehta 1,000.00, the DSA keeps 3,000.00', async () => {
    const { service, repo } = setup();
    const res = await service.calculateCommission(tx, ctx(), input({ connectorId: 'con_rao' }));

    expect(res.calculation.grossAmount).toBe('10000.00');
    expect(
      res.payables.map((p) => [p.connectorId, p.amount, p.splitKind, p.splitLevel, p.sourceConnectorId]),
    ).toEqual([
      ['con_rao', '6000.00', 'DIRECT', 0, 'con_rao'],
      ['con_mehta', '1000.00', 'OVERRIDE', 1, 'con_rao'],
    ]);
    // The line the endpoint returned before P2-03 is still there: the lead's own connector.
    expect(res.payable?.connectorId).toBe('con_rao');
    expect(repo.payables).toHaveLength(2);
    const paid = repo.payables.reduce((a, p) => a + Math.round(Number(p.amount) * 100), 0);
    expect(10_000_00 - paid).toBe(3_000_00); // what the DSA keeps
  });

  it('TEST-P203-02 the payable rates of one calculation never add up to more than 100%', async () => {
    const greedy: ConnectorChainLink = { connectorId: 'con_rao', shareRate: 0.95, overrideRate: 0.1 };
    const { service, repo } = setup({ con_rao: [greedy, MEHTA] });
    await expect(
      service.calculateCommission(tx, ctx(), input({ connectorId: 'con_rao' })),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', httpStatus: 422 });
    // Nothing partial is written for the refused calculation's payables.
    expect(repo.payables).toHaveLength(0);

    // A manual share that pushes the chain past 100% is refused the same way.
    const ok = setup();
    await expect(
      ok.service.calculateCommission(tx, ctx(), input({ connectorId: 'con_rao', connectorShareRate: 0.95 })),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('TEST-P203-03 a connector with no parent is paid its own share only, 70% when none is configured', async () => {
    const { service } = setup({
      con_solo: [{ connectorId: 'con_solo', shareRate: null, overrideRate: null }],
    });
    const res = await service.calculateCommission(tx, ctx(), input({ connectorId: 'con_solo' }));
    expect(res.payables).toHaveLength(1);
    expect(res.payables[0]!.amount).toBe('7000.00');
    expect(res.payables[0]!.splitKind).toBe('DIRECT');
  });

  it('TEST-P203-04 without the hierarchy port the lead’s own connector is still paid (calculation never fails on it)', async () => {
    const repo = new InMemoryFinanceRepository();
    repo.plans.push(plan());
    const service = new FinanceService({ repository: repo });
    const res = await service.calculateCommission(tx, ctx(), input({ connectorId: 'con_rao' }));
    expect(res.payables.map((p) => p.connectorId)).toEqual(['con_rao']);
  });

  it('TEST-P203-05 rounding to the paise: the remainder stays with the DSA and the payables never exceed the commission', async () => {
    const { service, repo } = setup();
    // 333,333.33 at 1.00% is 3,333.33; Rao 60% = 1,999.998 -> 2,000.00 (half-up); Mehta 10% = 333.333 -> 333.33 (down).
    const res = await service.calculateCommission(
      tx,
      ctx(),
      input({ connectorId: 'con_rao', basisAmount: '333333.33' }),
    );
    expect(res.calculation.grossAmount).toBe('3333.33');
    expect(res.payables.map((p) => p.amount)).toEqual(['2000.00', '333.33']);
    const paid = repo.payables.reduce((a, p) => a + Math.round(Number(p.amount) * 100), 0);
    expect(paid).toBeLessThanOrEqual(333_333);
  });

  it('TEST-P203-06 a parent’s own lead pays the parent its direct share and nothing above it', async () => {
    const { service } = setup();
    const res = await service.calculateCommission(
      tx,
      ctx(),
      input({ connectorId: 'con_mehta', connectorShareRate: 0.7 }),
    );
    expect(res.payables).toHaveLength(1);
    expect(res.payables[0]).toMatchObject({ connectorId: 'con_mehta', amount: '7000.00', splitLevel: 0 });
  });
});

describe('P2-03 automatic commission splits up the partner chain', () => {
  const SLAB_PLAN = (): CommissionPlanRow => plan();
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
    repo.plans.push(SLAB_PLAN());
    // 1,000,000.00 at 1.00% (a 100 bps slab) is the spec's commission of 10,000.00.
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
    const deps = {
      txRunner,
      connectorHierarchyPort: hierarchy({ con_rao: [RAO, MEHTA] }),
    } as unknown as ApiDeps;
    return { repo, subscriber: createCommissionSubscriber(deps, repo) };
  }
  const relay = () => relayContext(TENANT, 'corr-auto', new Date('2026-11-30T09:00:00.000Z'));

  it('TEST-P203-07 a verified tranche on Rao’s lead creates Rao 6,000.00 and Mehta 1,000.00 without anyone calling calculate', async () => {
    const { repo, subscriber } = auto();
    await subscriber(relay(), event('con_rao'));
    expect(repo.calculations).toHaveLength(1);
    expect(repo.payables.map((p) => [p.connector_id, p.amount, p.split_kind])).toEqual([
      ['con_rao', '6000.00', 'DIRECT'],
      ['con_mehta', '1000.00', 'OVERRIDE'],
    ]);
  });

  it('TEST-P203-08 an organic lead (no connector) creates the calculation and no payable; a redelivery adds nothing', async () => {
    const { repo, subscriber } = auto();
    await subscriber(relay(), event(null));
    await subscriber(relay(), event(null));
    expect(repo.calculations).toHaveLength(1);
    expect(repo.payables).toHaveLength(0);
  });
});
