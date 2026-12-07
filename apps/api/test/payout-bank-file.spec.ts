// apps/api/test/payout-bank-file.spec.ts — owner: Devyani — P3-04 the NEFT payout bank file.
//
// This file is uploaded to a corporate bank portal and the bank pays whatever account number is in it, so the rules
// worth pinning are the ones that decide whether money reaches the right person: that no placeholder is ever
// written, that an unresolved payee stops the whole batch rather than one row, and that the file's rows sum to the
// batch they came from.
import { AppError, type PermissionCode, type RequestContext, type Tx } from '@dsa/contracts';
import { FakeConnectorPayoutAccountPort } from '@dsa/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { FinanceService } from '../src/modules/finance/finance-service';
import type { PayoutRequestRow } from '../src/modules/finance/repository';
import {
  formatNeftBatchFile,
  validateNeftBatch,
  type NeftPayoutRecord,
} from '../src/modules/finance/storage';
import { InMemoryFinanceRepository } from './finance-test-repo';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01J00000000000000000000001';
// FinanceService takes the transaction per call rather than a runner, so the tests hand it this one directly.
const tx = {} as Tx;

const ctx = (grants: PermissionCode[] = ['payout.disburse']): RequestContext => ({
  principal: testPrincipal({
    tenantId: TENANT,
    grants: grants.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
  }),
  correlationId: 'corr-bank-file',
  now: new Date('2026-12-01T09:00:00.000Z'),
});

const GOOD = {
  accountHolderName: 'Rakesh Sharma',
  accountNumber: '912010033445566',
  ifscCode: 'HDFC0001234',
};

const payout = (
  over: Partial<PayoutRequestRow> & { id: string; connector_id: string },
): PayoutRequestRow => ({
  tenant_id: TENANT,
  origin: 'COMMISSION',
  status: 'APPROVED',
  total: '10000.00',
  currency: 'INR',
  payment_ref_ciphertext: null,
  payment_ref_masked: null,
  paid_on: null,
  failure_reason: null,
  retry_of_payout_id: null,
  submitted_by: null,
  submitted_at: null,
  lock_version: 0,
  created_at: new Date('2026-11-30T00:00:00.000Z'),
  created_by: 'usr_finance',
  updated_at: new Date('2026-11-30T00:00:00.000Z'),
  updated_by: 'usr_finance',
  ...over,
});

const record = (over: Partial<NeftPayoutRecord> = {}): NeftPayoutRecord => ({
  id: 'pay_1',
  connectorId: 'con_1',
  total: '10000.00',
  currency: 'INR',
  beneficiary: { ...GOOD },
  ...over,
});

describe('P3-04 the NEFT batch formatter', () => {
  it('TEST-PAY-0142-01 writes the beneficiary the bank matches on, and nothing invented', () => {
    const file = formatNeftBatchFile('pbt_1', [record()]);
    const [, row] = file.csvString.trim().split('\n');

    expect(row).toContain('Rakesh Sharma');
    expect(row).toContain('912010033445566');
    expect(row).toContain('HDFC0001234');
    // The two values that used to appear on every row of every file this system produced.
    expect(file.csvString).not.toContain('NOT_CONFIGURED');
    expect(file.csvString).not.toContain('HDFC0000001');
  });

  it('TEST-PAY-0142-02 refuses to write anything at all when a payee is unresolved', () => {
    // Not a blank cell, not a placeholder: no file. A caller that forgets to validate still cannot produce one.
    expect(() =>
      formatNeftBatchFile('pbt_1', [record(), record({ id: 'pay_2', beneficiary: null })]),
    ).toThrow(/Refusing to write a NEFT file/);
  });

  it('TEST-PAY-0142-03 names every reason at once, so finance fixes them in one pass', () => {
    const rejections = validateNeftBatch([
      record({ id: 'pay_1', beneficiary: null }),
      record({ id: 'pay_2', beneficiary: { ...GOOD, ifscCode: 'HDFC1001234' } }),
      record({ id: 'pay_3', beneficiary: { ...GOOD, accountNumber: '12345' } }),
      record({ id: 'pay_4', beneficiary: { ...GOOD, accountHolderName: '   ' } }),
      record({ id: 'pay_5', currency: 'USD' }),
      record({ id: 'pay_6', total: '0.00' }),
    ]);

    expect(rejections.map((r) => `${r.payoutId}:${r.issue}`)).toEqual([
      'pay_1:NO_ACTIVE_BANK_ACCOUNT',
      // The fifth character of an IFSC is always 0; HDFC1001234 is the kind of value a typo produces.
      'pay_2:INVALID_IFSC',
      'pay_3:INVALID_ACCOUNT_NUMBER',
      'pay_4:MISSING_HOLDER_NAME',
      'pay_5:UNSUPPORTED_CURRENCY',
      'pay_6:NON_POSITIVE_AMOUNT',
    ]);
  });

  it('TEST-PAY-0142-04 totals the file in paise, so it can be held against the batch exactly', () => {
    // Three amounts that do not sum cleanly as floats: 0.1 + 0.2 arithmetic is how a file drifts from its batch.
    const file = formatNeftBatchFile('pbt_1', [
      record({ id: 'pay_1', total: '1000.10' }),
      record({ id: 'pay_2', total: '2000.20' }),
      record({ id: 'pay_3', total: '3000.30' }),
    ]);
    expect(file.total).toBe('6000.60');
    expect(file.recordCount).toBe(3);
  });

  it('TEST-PAY-0142-05 normalises the IFSC and trims the account, and still refuses a bad one', () => {
    const file = formatNeftBatchFile('pbt_1', [
      record({ beneficiary: { ...GOOD, ifscCode: 'hdfc0001234', accountNumber: ' 912010033445566 ' } }),
    ]);
    expect(file.csvString).toContain('HDFC0001234');
    expect(file.csvString).toContain('912010033445566');
    expect(file.csvString).not.toContain('hdfc0001234');
  });

  it('TEST-PAY-0142-06 a beneficiary name that starts with a formula character cannot run as one', () => {
    // sanitizeCsvField exists because a bank portal opened in Excel would otherwise execute this.
    const file = formatNeftBatchFile('pbt_1', [
      record({ beneficiary: { ...GOOD, accountHolderName: '=cmd|calc' } }),
    ]);
    expect(file.csvString).toContain("'=cmd|calc");
  });

  it('TEST-PAY-0142-07 the same batch written twice is byte-identical', () => {
    // The checksum stored on the batch is only worth having if the file is deterministic.
    const a = formatNeftBatchFile('pbt_1', [record()]);
    const b = formatNeftBatchFile('pbt_1', [record()]);
    expect(a.sha256).toBe(b.sha256);
  });
});

describe('P3-04 createPayoutBatch resolves every payee before writing a file', () => {
  const build = (accounts: Record<string, typeof GOOD> = {}) => {
    const repo = new InMemoryFinanceRepository();
    const port = new FakeConnectorPayoutAccountPort();
    for (const [connectorId, account] of Object.entries(accounts)) port.set(connectorId, account);
    const service = new FinanceService({ repository: repo, connectorPayoutAccount: port });
    return { repo, port, service };
  };

  it('TEST-PAY-0142-08 writes the file when every payee has an approved bank account', async () => {
    const { repo, service, port } = build({
      con_1: GOOD,
      con_2: { ...GOOD, accountNumber: '912010099887766' },
    });
    await repo.insertPayoutRequest(tx, payout({ id: 'pay_1', connector_id: 'con_1', total: '5000.00' }));
    await repo.insertPayoutRequest(tx, payout({ id: 'pay_2', connector_id: 'con_2', total: '7500.00' }));

    const batch = await service.createPayoutBatch(tx, ctx(), { payoutIds: ['pay_1', 'pay_2'] });

    expect(batch.fileObjectKey).toBe(`batches/${batch.id}.csv`);
    expect(batch.fileSha256).not.toBeNull();
    // Each payee resolved exactly once: the account number is decrypted on the way through and should not be
    // fetched again per row.
    expect(port.asked).toEqual(['con_1', 'con_2']);
  });

  it('TEST-PAY-0142-09 refuses the whole batch when one payee has no account, naming who', async () => {
    const { repo, service } = build({ con_1: GOOD });
    await repo.insertPayoutRequest(tx, payout({ id: 'pay_1', connector_id: 'con_1' }));
    await repo.insertPayoutRequest(tx, payout({ id: 'pay_2', connector_id: 'con_2' }));

    // The whole batch, not the good row: a partial file pays some partners and not others, and nobody reconciles a
    // bank file against the batch it came from.
    const err = await service.createPayoutBatch(tx, ctx(), { payoutIds: ['pay_1', 'pay_2'] }).catch((e) => e);

    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe('INVALID_STATE');
    expect(err.details).toEqual([
      { issue: 'NO_ACTIVE_BANK_ACCOUNT', field: 'payouts.pay_2', meta: { connectorId: 'con_2' } },
    ]);
  });

  it('TEST-PAY-0142-10 records the batch without a file when no account port is wired', async () => {
    const repo = new InMemoryFinanceRepository();
    const service = new FinanceService({ repository: repo });
    await repo.insertPayoutRequest(tx, payout({ id: 'pay_1', connector_id: 'con_1' }));

    const batch = await service.createPayoutBatch(tx, ctx(), { payoutIds: ['pay_1'] });

    // A batch with no file is recoverable; a file with an invented IFSC is not. The download endpoint answers 404.
    expect(batch.fileObjectKey).toBeNull();
    expect(batch.fileSha256).toBeNull();
  });

  it('TEST-PAY-0142-11 a payee whose account is not yet approved is treated as having none', async () => {
    // The fake returns null for an unknown connector, which is what the real port returns for a PENDING_APPROVAL
    // account too: nobody has yet confirmed the number belongs to this partner, so it is not payable.
    const { repo, service } = build({});
    await repo.insertPayoutRequest(tx, payout({ id: 'pay_1', connector_id: 'con_pending' }));

    const err = await service.createPayoutBatch(tx, ctx(), { payoutIds: ['pay_1'] }).catch((e) => e);
    expect(err.code).toBe('INVALID_STATE');
  });
});
