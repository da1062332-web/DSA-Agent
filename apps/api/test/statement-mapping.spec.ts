// apps/api/test/statement-mapping.spec.ts — owner: Devyani — P2-02 the mapping that stops the parser guessing.
import { AppError, type PermissionCode, type RequestContext, type Tx, type TxRunner } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  InMemoryStatementMappingRepository,
  StatementMappingService,
} from '../src/modules/reconciliation/statement-mapping-service';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01J00000000000000000000001';
const LENDER = 'lnd_01J00000000000000000000001';
const tx = {} as Tx;
const fakeTxRunner: TxRunner = { withTenantTx: async (_ctx, fn) => fn(tx) };

const ctx = (grants: PermissionCode[] = ['finance.reconcile']): RequestContext => ({
  principal: testPrincipal({
    tenantId: TENANT,
    grants: grants.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
  }),
  correlationId: 'corr-mapping',
  now: new Date('2026-12-03T09:00:00.000Z'),
});

const input = () => ({
  columnMap: {
    'Loan A/c': 'loanAccount' as const,
    Borrower: 'customerName' as const,
    'Disbursed Amt': 'disbursedAmount' as const,
    Payout: 'commissionAmount' as const,
    'Paid On': 'paidOn' as const,
  },
  dateFormat: 'DD-MM-YYYY' as const,
  negativeNotation: 'MINUS' as const,
  hasHeaderRow: true,
  sheetName: null,
});

const build = () => {
  const repository = new InMemoryStatementMappingRepository();
  return { repository, service: new StatementMappingService({ repository, txRunner: fakeTxRunner }) };
};

describe('P2-02 lender statement mapping', () => {
  it('TEST-REC-250 the first save creates the mapping and needs no If-Match', async () => {
    const { service } = build();
    // There is no version to match before the first one exists, so demanding one would make it unsavable.
    const { mapping, created } = await service.saveMapping(ctx(), LENDER, input(), null);

    expect(created).toBe(true);
    expect(mapping.version).toBe(1);
    expect(mapping.lockVersion).toBe(0);
    expect(mapping.dateFormat).toBe('DD-MM-YYYY');
  });

  it('TEST-REC-251 replacing it without If-Match is refused once one exists', async () => {
    const { service } = build();
    await service.saveMapping(ctx(), LENDER, input(), null);

    await expect(service.saveMapping(ctx(), LENDER, input(), null)).rejects.toMatchObject({
      code: 'MALFORMED_REQUEST',
    });
  });

  it('TEST-REC-252 a stale If-Match is a conflict, not a silent overwrite', async () => {
    const { service } = build();
    await service.saveMapping(ctx(), LENDER, input(), null);
    await service.saveMapping(ctx(), LENDER, { ...input(), dateFormat: 'YYYY-MM-DD' }, 0);

    await expect(service.saveMapping(ctx(), LENDER, input(), 0)).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
    });
  });

  it('TEST-REC-253 every save bumps the version, so a statement can record which reading produced it', async () => {
    const { service } = build();
    await service.saveMapping(ctx(), LENDER, input(), null);
    const second = await service.saveMapping(ctx(), LENDER, { ...input(), negativeNotation: 'BRACKETS' }, 0);

    expect(second.mapping.version).toBe(2);
    expect(second.mapping.lockVersion).toBe(1);
    expect(second.mapping.negativeNotation).toBe('BRACKETS');
  });

  it('TEST-REC-254 a lender with no mapping is a 404, which is what keeps the old parser in use', async () => {
    const { service } = build();
    await expect(service.getMapping(ctx(), LENDER)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('TEST-REC-255 reading and saving both need finance.reconcile', async () => {
    const { service } = build();
    await expect(service.getMapping(ctx(['application.read']), LENDER)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      service.saveMapping(ctx(['application.read']), LENDER, input(), null),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('TEST-REC-257 saving against a lender the tenant does not hold is 404, not a validation error', async () => {
    // TEST-SEC-001 caught this: the absence of a mapping and the absence of the lender look the same to
    // findByLender, so naming another tenant's lender took the create path, was stopped by the composite foreign
    // key, and came back 422 about a column map. The database held, but the answer named the wrong problem.
    const { service, repository } = build();
    repository.knownLenders.add(`${TENANT}:${LENDER}`);

    await expect(
      service.saveMapping(ctx(), 'lnd_01J00000000000000000000009', input(), null),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.saveMapping(ctx(), LENDER, input(), null)).resolves.toMatchObject({ created: true });
  });

  it("TEST-REC-256 one tenant's mapping is never another's", async () => {
    const { service, repository } = build();
    await service.saveMapping(ctx(), LENDER, input(), null);

    const other = {
      ...ctx(),
      principal: { ...ctx().principal, tenantId: 'ten_01J00000000000000000000002' },
    } as RequestContext;
    await expect(service.getMapping(other, LENDER)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(repository.rows.size).toBe(1);
  });
});
