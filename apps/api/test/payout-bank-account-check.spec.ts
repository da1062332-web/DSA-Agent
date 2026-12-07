// AUD-P1-02 (owner decision 2026-12-08): a payout is requested, and approved, only for a partner with an approved bank account. TEST-PBA.
// The service is run against the in-memory repository and the fake port, so every refusal is checked on its own; the same rule against a real
// database, through the partner portal route, is in payout-bank-account-check.int.spec.ts. Synthetic data only.
import type { RequestContext, Tx } from '@dsa/contracts';
import { FakeConnectorPayoutAccountPort } from '@dsa/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { FinanceService } from '../src/modules/finance/finance-service';
import {
  assertPayeeHasBankAccount,
  PAYEE_BANK_ACCOUNT_REQUIRED,
} from '../src/modules/finance/payee-bank-account';
import { InMemoryFinanceRepository } from './finance-test-repo';
import { testPrincipal } from './support/fake-auth';

const CON = 'con_01JPBA00000000000000000001';
const tx = {} as Tx;
const ctxOf = (id: string, codes: string[]): RequestContext => ({
  principal: testPrincipal({
    id,
    grants: codes.map((code) => ({ code: code as never, scope: 'TENANT' as const, branchIds: [] })),
  }),
  correlationId: `corr-${id}`,
  now: new Date(),
});
const maker = ctxOf('usr_pba_maker', ['payout.request']);
const checker = ctxOf('usr_pba_checker', ['payout.approve']);
const ACCOUNT = {
  accountHolderName: 'Synthetic Holder',
  accountNumber: '912010033445566',
  ifscCode: 'HDFC0001234',
};

async function setup(withPort = true) {
  const repo = new InMemoryFinanceRepository();
  const accounts = new FakeConnectorPayoutAccountPort();
  const service = new FinanceService({
    repository: repo,
    ...(withPort ? { connectorPayoutAccount: accounts } : {}),
  });
  const payable = async (n: string) => {
    const id = `cpay_01JPBA0000000000000000000${n}`;
    await repo.insertCommissionPayable(tx, {
      id,
      tenant_id: maker.principal.tenantId,
      calculation_id: `ccal_01JPBA000000000000000000${n}1`,
      connector_id: CON,
      share_rate: '0.700000',
      amount: '12000.00',
      currency: 'INR',
      state: 'ELIGIBLE',
      hold_reasons: null,
      eligibility_decision_id: null,
      lock_version: 0,
      created_at: new Date(),
      created_by: maker.principal.id,
      updated_at: new Date(),
      updated_by: maker.principal.id,
    });
    return id;
  };
  const request = (payableId: string) =>
    service.createPayoutRequest(tx, maker, {
      connectorId: CON,
      origin: 'FINANCE',
      payableIds: [payableId as never],
    });
  return { repo, accounts, service, payable, request };
}

describe('payout bank account check (TEST-PBA)', () => {
  it('TEST-PBA-01 a payout request for a partner with no approved bank account is refused, and nothing is written', async () => {
    const { repo, payable, request } = await setup();
    const id = await payable('1');
    const err = await request(id).catch((e) => e);
    expect(err).toMatchObject({ code: 'INVALID_STATE' });
    expect(err.details?.[0]).toEqual({ field: 'connectorId', issue: PAYEE_BANK_ACCOUNT_REQUIRED });
    expect(err.message).toMatch(/Bank accounts tab/);
    // The payable is still free: not IN_PAYOUT, and no payout line holds it.
    expect((await repo.findCommissionPayableById(tx, maker.principal.tenantId, id))?.state).toBe('ELIGIBLE');
    expect(await repo.findActivePayoutLineForPayable(tx, maker.principal.tenantId, id)).toBeNull();
  });

  it('TEST-PBA-02 with an approved account the request is created, and the account number is never read to decide', async () => {
    const { accounts, payable, request } = await setup();
    accounts.set(CON, ACCOUNT);
    const payout = await request(await payable('2'));
    expect(payout.status).toBe('SUBMITTED');
    expect(accounts.checked).toEqual([CON]);
    expect(accounts.asked).toEqual([]); // getActiveAccount decrypts the number; the check uses hasActiveAccount only
  });

  it('TEST-PBA-03 an approval is refused when the account is gone since the request; a rejection is not', async () => {
    const { repo, accounts, service, payable, request } = await setup();
    accounts.set(CON, ACCOUNT);
    const first = await request(await payable('3'));
    const second = await request(await payable('4'));
    accounts.accounts.delete(CON); // disabled after the requests were made

    const err = await service
      .approvePayoutRequest(tx, checker, first.id, { decision: 'APPROVED' })
      .catch((e) => e);
    expect(err).toMatchObject({ code: 'INVALID_STATE' });
    expect(err.details?.[0]).toMatchObject({ issue: PAYEE_BANK_ACCOUNT_REQUIRED });
    expect((await repo.findPayoutRequestById(tx, maker.principal.tenantId, first.id))?.status).toBe(
      'SUBMITTED',
    );

    const rejected = await service.approvePayoutRequest(tx, checker, second.id, { decision: 'REJECTED' });
    expect(rejected.decision).toBe('REJECTED');

    accounts.set(CON, ACCOUNT); // restored: the first request can now be approved
    const approved = await service.approvePayoutRequest(tx, checker, first.id, { decision: 'APPROVED' });
    expect(approved.decision).toBe('APPROVED');
  });

  it('TEST-PBA-04 each audience is told what to do, and no message holds a connector id or a digit run', async () => {
    const accounts = new FakeConnectorPayoutAccountPort();
    const messages: Record<string, string> = {};
    for (const audience of ['PARTNER', 'STAFF', 'APPROVER'] as const) {
      const err = await assertPayeeHasBankAccount(accounts, tx, maker, CON, audience).catch((e) => e);
      expect(err).toMatchObject({ code: 'INVALID_STATE' });
      messages[audience] = err.message;
      expect(err.message).not.toContain(CON);
      expect(err.message).not.toMatch(/\d{4,}/);
    }
    expect(messages.PARTNER).toMatch(/relationship manager/);
    expect(messages.STAFF).toMatch(/connector\.bank_change_approve/);
    expect(messages.APPROVER).toMatch(/reject the request/);
  });

  it('TEST-PBA-05 without the port the service alone has nothing to ask and does not refuse (production wires it: TEST-WIRING)', async () => {
    const { payable, request } = await setup(false);
    const payout = await request(await payable('5'));
    expect(payout.status).toBe('SUBMITTED');
  });
});
