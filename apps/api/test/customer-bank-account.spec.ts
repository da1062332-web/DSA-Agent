// Customer bank account validation, encryption, and application/lender-case blocking unit tests.
import {
  AppError,
  CustomerBankAccountUpsert,
  ErrorEnvelope,
  maskAccountNumber,
  type ApplicationPort,
  type BorrowerFinancialsPort,
  type ConsentPort,
  type PermissionCode,
  type RequestContext,
  type Tx,
  type TxRunner,
} from '@dsa/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  decryptIdentityField,
  encryptIdentityField,
} from '../src/modules/crm/customers/identity-crypto';
import { assertPrimaryCustomerHasBankAccount } from '../src/modules/origination/applications/bank-account-guard';
import { InMemoryLenderCaseRepository } from '../src/modules/origination/lender-cases/repository';
import { LenderCaseService } from '../src/modules/origination/lender-cases/service';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const APP_ID = 'app_01HZX0000000000000000000AA';
const CUST_ID = 'cust_01HZX0000000000000000000CC';
const CASE_ID = 'lcs_01HZX0000000000000000000LC';
const LENDER_ID = 'lnd_01HZX0000000000000000000LN';
const TENANT_ID = 'ten_01JTESTTENANTA0000000000000';

const financialsWithBank = (hasBankAccount: boolean): BorrowerFinancialsPort => ({
  async getFinancials() {
    return [
      {
        customerId: CUST_ID,
        partyType: 'INDIVIDUAL',
        monthlyIncome: { amount: '50000.00', currency: 'INR' },
        monthlyObligations: { amount: '0.00', currency: 'INR' },
        employmentType: 'SALARIED',
        constitution: null,
        vintageMonths: 24,
        birthYear: 1992,
        pincode: '400001',
        hasBankAccount,
      },
    ];
  },
});

const stubKyselyTx = (rowsByMatch: Array<[string, Record<string, unknown>[]]>) =>
  ({
    getExecutor: () => ({
      transformQuery: (node: unknown) => node,
      compileQuery: (node: { sql?: string }) => ({ sql: node.sql ?? '', parameters: [], query: node }),
      executeQuery: async (compiled: { sql?: string; query?: { fragments?: string[] } }) => {
        const text = (compiled.query?.fragments ?? [compiled.sql ?? '']).join(' ');
        for (const [needle, rows] of rowsByMatch) {
          if (text.includes(needle)) return { rows };
        }
        return { rows: [] };
      },
    }),
  }) as unknown as Tx;

describe('Customer bank account contracts & blockers', () => {
  it('validates IFSC, 9-18 digit account number, account type and S3 guard on holder/bank name', () => {
    expect(
      CustomerBankAccountUpsert.safeParse({
        accountHolderName: 'Synthetic Borrower',
        bankName: 'HDFC Bank',
        accountNumber: '123456789012',
        ifscCode: 'hdfc0001234',
        accountType: 'SAVINGS',
      }).success,
    ).toBe(true);

    expect(
      CustomerBankAccountUpsert.safeParse({
        accountHolderName: 'Synthetic Borrower',
        bankName: 'HDFC Bank',
        accountNumber: '12345',
        ifscCode: 'HDFC0001234',
        accountType: 'SAVINGS',
      }).success,
    ).toBe(false);

    expect(
      CustomerBankAccountUpsert.safeParse({
        accountHolderName: 'Synthetic Borrower',
        bankName: 'HDFC Bank',
        accountNumber: '123456789012',
        ifscCode: 'INVALID',
        accountType: 'CURRENT',
      }).success,
    ).toBe(false);

    expect(
      CustomerBankAccountUpsert.safeParse({
        accountHolderName: 'ABCDE1234F',
        bankName: 'HDFC Bank',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
        accountType: 'SAVINGS',
      }).success,
    ).toBe(false);
  });

  it('encrypts and masks customer bank account number bound to tenant and customer', () => {
    const prev = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = 'synthetic-test-encryption-key-material-32bytes';
    try {
      const cipher = encryptIdentityField(TENANT_ID, CUST_ID, 'BANK_ACCOUNT_NUMBER', '123456789012');
      expect(cipher.toString('utf8')).not.toContain('123456789012');
      expect(decryptIdentityField(TENANT_ID, CUST_ID, 'BANK_ACCOUNT_NUMBER', cipher)).toBe('123456789012');
      expect(maskAccountNumber('123456789012')).toBe('********9012');
    } finally {
      if (prev === undefined) delete process.env.ENCRYPTION_KEY;
      else process.env.ENCRYPTION_KEY = prev;
    }
  });

  it('assertPrimaryCustomerHasBankAccount blocks with 422 COMPLETENESS_FAILED when missing and passes when present', async () => {
    const tx = stubKyselyTx([['from application_party', [{ customer_id: CUST_ID }]]]);
    await expect(
      assertPrimaryCustomerHasBankAccount(
        { borrowerFinancialsPort: financialsWithBank(false) },
        tx,
        APP_ID,
        CUST_ID,
      ),
    ).rejects.toMatchObject({
      code: 'COMPLETENESS_FAILED',
      details: [{ field: 'bankAccount', issue: 'BANK_ACCOUNT_REQUIRED' }],
    });

    await expect(
      assertPrimaryCustomerHasBankAccount(
        { borrowerFinancialsPort: financialsWithBank(true) },
        tx,
        APP_ID,
        CUST_ID,
      ),
    ).resolves.toBeUndefined();
  });

  it('blocks lender case buildPackage and submitCase when primary customer has no bank account', async () => {
    const repo = new InMemoryLenderCaseRepository();
    const ctx: RequestContext = {
      principal: testPrincipal({
        tenantId: TENANT_ID,
        primaryBranchId: 'br_1',
        grants: [
          { code: 'lender_case.submit', scope: 'TENANT', branchIds: [] },
          { code: 'application.read', scope: 'TENANT', branchIds: [] },
        ] satisfies { code: PermissionCode; scope: 'TENANT'; branchIds: string[] }[],
      }),
      correlationId: 'corr_bank_1',
      now: new Date(),
    };
    const txRunner: TxRunner = {
      async withTenantTx<T>(_c: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
        return fn({} as Tx);
      },
    };
    const seedCase = (status: 'DRAFT' | 'PACKAGE_READY', id: string) =>
      repo.insertCase({} as Tx, {
        id,
        tenant_id: TENANT_ID,
        application_id: APP_ID,
        lender_id: LENDER_ID,
        product_version_id: 'prv_1',
        empanelment_id: 'emp_1',
        attempt_no: 1,
        status,
        package_id: status === 'PACKAGE_READY' ? 'pkg_1' : null,
        submission_channel: null,
        lender_reference: null,
        submitted_at: null,
        last_status_at: new Date(),
        status_source: 'MANUAL',
        decline_reason_code: null,
        staleness_flag: false,
        tags: [],
        lock_version: 1,
        created_by: 'usr_1',
        updated_by: 'usr_1',
        created_at: new Date(),
        updated_at: new Date(),
      });

    await seedCase('DRAFT', CASE_ID);
    const case2 = `${CASE_ID}_2`;
    await seedCase('PACKAGE_READY', case2);
    await repo.insertPackage({} as Tx, {
      id: 'pkg_1',
      tenant_id: TENANT_ID,
      lender_case_id: case2,
      kind: 'SUBMISSION',
      manifest: {},
      manifest_sha256: 'a'.repeat(64),
      consent_ids: ['cnst_1'],
      built_by: 'usr_1',
      built_at: new Date(),
      frozen_at: new Date(),
    });

    const service = new LenderCaseService({
      repository: repo,
      applicationPort: {
        async getApplicationSummary() {
          return {
            id: APP_ID,
            branchId: 'br_1',
            customerId: CUST_ID,
            productCategory: 'PL',
            status: 'READY_FOR_SUBMISSION',
            subStatus: null,
            version: 1,
            salesOwnerId: 'usr_1',
            leadId: null,
            connectorId: null,
          };
        },
      } as unknown as ApplicationPort,
      consentPort: {
        async findActive() {
          return { consentId: 'cnst_1' };
        },
      } as unknown as ConsentPort,
      borrowerFinancialsPort: financialsWithBank(false),
    });

    const app = createTestApp({
      deps: {
        txRunner,
        lenderCaseRepository: repo,
        applicationPort: {
          async getApplicationSummary() {
            return {
              id: APP_ID,
              branchId: 'br_1',
              customerId: CUST_ID,
              productCategory: 'PL',
              status: 'READY_FOR_SUBMISSION',
              subStatus: null,
              version: 1,
              salesOwnerId: 'usr_1',
              leadId: null,
              connectorId: null,
            };
          },
        } as unknown as ApplicationPort,
        consentPort: {
          async findActive() {
            return { consentId: 'cnst_1' };
          },
        } as unknown as ConsentPort,
        borrowerFinancialsPort: financialsWithBank(false),
      } as never,
      auth: fakeAuth(ctx.principal),
    });

    const res = await request(app)
      .post(`/v1/lender-cases/${CASE_ID}/package`)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', 'pkg-bank-block-1')
      .send({ kind: 'SUBMISSION', freeze: true });
    expect(res.status).toBe(422);
    const err = ErrorEnvelope.parse(res.body).error;
    expect(err.code).toBe('COMPLETENESS_FAILED');
    expect(err.details?.[0]).toMatchObject({ field: 'bankAccount', issue: 'BANK_ACCOUNT_REQUIRED' });

    await expect(
      service.submitCase({} as Tx, ctx, case2, { channel: 'PORTAL' }, 1, 'submit-bank-block-1'),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      service.submitCase({} as Tx, ctx, case2, { channel: 'PORTAL' }, 1, 'submit-bank-block-2'),
    ).rejects.toMatchObject({
      code: 'COMPLETENESS_FAILED',
      details: [{ field: 'bankAccount', issue: 'BANK_ACCOUNT_REQUIRED' }],
    });
  });
});
