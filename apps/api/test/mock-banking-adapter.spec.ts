// P4-15 7.3 TEST-BANK-ADP: the simulated bank-statement analysis adapter (BANKING.ANALYSE). Owner: Vaibhav. No database, no network.
import { STANDARD_CAPABILITY_DESCRIPTORS, type IntegrationConnection } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import type { AdapterCallContext } from '../src/modules/integrations/adapter';
import { verifyInboundSignature } from '../src/modules/integrations/inbound-webhooks';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import {
  BANKING_ANALYSE,
  MockBankingAdapter,
  buildMockWebhook,
  rupeesToPaise,
  toAnalysisOutcome,
  type BankAnalysisOutcome,
  type MockBankingConfig,
} from '../src/modules/integrations/providers/mock-banking-adapter';

const ctx: AdapterCallContext = {
  correlationId: 'cor_bank_1',
  tenantId: 'ten_demo_01',
  environment: 'SANDBOX',
};
const submit = { action: 'SUBMIT', analysisId: 'bsa_01', documentVersionIds: ['dver_1', 'dver_2'] };
const run = (input: unknown, config: MockBankingConfig = {}, nodeEnv = 'test', meta = ctx) =>
  new MockBankingAdapter(() => nodeEnv).execute<unknown, BankAnalysisOutcome>(
    BANKING_ANALYSE,
    input,
    config,
    {},
    meta,
  );

const connection = (over: Partial<IntegrationConnection> = {}): IntegrationConnection => ({
  id: 'itc_01JBANK00000000000000001',
  tenantId: 'ten_demo_01',
  provider: 'MOCK_BANKING',
  capability: BANKING_ANALYSE,
  environment: 'SANDBOX',
  credentialRef: 'vault://tenants/ten_demo_01/sandbox/mock_banking/credentials',
  config: {},
  status: 'ACTIVE',
  health: null,
  lockVersion: 1,
  createdAt: '2026-11-28T00:00:00.000Z',
  createdBy: 'usr_system',
  updatedAt: '2026-11-28T00:00:00.000Z',
  updatedBy: 'usr_system',
  ...over,
});

describe('P4-15 mock banking adapter (BANKING.ANALYSE)', () => {
  it('TEST-BANK-ADP-01 submit returns SUBMITTED with a vendor reference that is stable for the same analysis and tenant', async () => {
    const a = await run(submit);
    const b = await run(submit);
    expect(a.success).toBe(true);
    expect(a.data).toEqual({
      status: 'SUBMITTED',
      vendorReference: expect.stringMatching(/^mbk_[0-9a-f]{24}$/),
    });
    expect(b.data!.vendorReference).toBe(a.data!.vendorReference);
    const other = await run(submit, {}, 'test', { ...ctx, tenantId: 'ten_other' });
    expect(other.data!.vendorReference).not.toBe(a.data!.vendorReference);
  });

  it('TEST-BANK-ADP-02 poll returns a COMPLETED summary in paise with only the last four account digits', async () => {
    const r = await run({ action: 'POLL', vendorReference: 'mbk_x' });
    expect(r.success).toBe(true);
    // 7.6.1: the completed result carries the vendor's PDF report.
    expect(r.data!.status === 'COMPLETED' && r.data!.report).toMatchObject({
      fileName: 'bank-analysis-mbk_x.pdf',
    });
    if (r.data!.status === 'COMPLETED' && r.data!.report) {
      expect(Buffer.from(r.data!.report.contentBase64, 'base64').subarray(0, 5).toString('latin1')).toBe(
        '%PDF-',
      );
    }
    expect(r.data).toMatchObject({
      status: 'COMPLETED',
      vendorReference: 'mbk_x',
      summary: {
        periodFrom: '2026-05-01',
        periodTo: '2026-10-31',
        avgBalancePaise: '4230000',
        avgSalaryPaise: '8500000',
        emiDebitsPaise: '1250000',
        bounceCount: 3,
        cashDepositShare: '7.50',
        accountLast4: '4567',
      },
    });
    expect(JSON.stringify(r)).not.toContain('000011114567');
  });

  it('TEST-BANK-ADP-03 poll can be still pending or failed with a fixed code; a garbled answer is an error, never a summary', async () => {
    expect((await run({ action: 'POLL', vendorReference: 'r' }, { pollResult: 'PENDING' })).data).toEqual({
      status: 'SUBMITTED',
      vendorReference: 'r',
    });
    expect((await run({ action: 'POLL', vendorReference: 'r' }, { pollResult: 'FAILED' })).data).toEqual({
      status: 'FAILED',
      vendorReference: 'r',
      failureCode: 'PASSWORD_PROTECTED',
    });
    const garbled = await run({ action: 'POLL', vendorReference: 'r' }, { pollResult: 'GARBLED' });
    expect(garbled.success).toBe(false);
    expect(garbled.data).toBeUndefined();
  });

  it('TEST-BANK-ADP-04 vendor errors go through normalizeExternalError; a retryable error is never success', async () => {
    const cases: [MockBankingConfig['simulateError'], string, boolean][] = [
      ['TIMEOUT', 'DEPENDENCY_UNAVAILABLE', true],
      ['RATE_LIMIT', 'RATE_LIMITED', true],
      ['AUTH_FAILURE', 'INTERNAL_ERROR', false],
      ['BAD_REQUEST', 'VALIDATION_ERROR', false],
    ];
    for (const [simulateError, code, retryable] of cases) {
      for (const input of [submit, { action: 'POLL', vendorReference: 'r' }]) {
        const r = await run(input, { simulateError });
        expect(r.success, simulateError).toBe(false);
        expect(r.data).toBeUndefined();
        expect(r.error).toMatchObject({ code, retryable });
      }
    }
  });

  it('TEST-BANK-ADP-05 invalid input is refused: no documents, more than 24, or an unknown action', async () => {
    for (const bad of [
      { ...submit, documentVersionIds: [] },
      { ...submit, documentVersionIds: Array.from({ length: 25 }, (_, i) => `dver_${i}`) },
      { action: 'DELETE' },
    ]) {
      const r = await run(bad);
      expect(r.success).toBe(false);
      expect(r.error).toMatchObject({ code: 'VALIDATION_ERROR', retryable: false });
    }
  });

  it('TEST-BANK-ADP-06 the adapter refuses on its own under NODE_ENV=production and for a PRODUCTION connection', async () => {
    for (const r of [
      await run(submit, {}, 'production'),
      await run(submit, {}, 'test', { ...ctx, environment: 'PRODUCTION' }),
    ]) {
      expect(r.success).toBe(false);
      expect(r.error).toMatchObject({ code: 'INTERNAL_ERROR', retryable: false });
    }
    expect((await new MockBankingAdapter(() => 'production').checkHealth({}, {})).healthy).toBe(false);
  });

  it('TEST-BANK-ADP-07 the registry serves it in a sandbox and refuses it in production before the adapter runs', async () => {
    const ok = await new IntegrationRegistry(undefined, { nodeEnv: () => 'test' }).executeOperation(
      connection(),
      BANKING_ANALYSE,
      submit,
      {
        correlationId: 'c',
      },
    );
    expect(ok.success).toBe(true);
    const prod = new IntegrationRegistry(undefined, { nodeEnv: () => 'production' });
    expect(prod.isSimulated(prod.getAdapter('MOCK_BANKING')!)).toBe(true);
    await expect(
      prod.executeOperation(connection(), BANKING_ANALYSE, submit, { correlationId: 'c' }),
    ).rejects.toThrow(/simulated and is not allowed in production/);
  });

  it('TEST-BANK-ADP-08 a mock webhook verifies with the inbound check, fails with another secret, and maps like a poll', () => {
    const report = {
      reference: 'mbk_w',
      state: 'DONE',
      report: {
        accountNumber: '123456789012',
        from: '2026-04-01',
        to: '2026-09-30',
        averageBalance: '42300.50',
        averageSalary: null,
        emiDebits: '0',
        bounces: 0,
        cashDepositPercent: 100,
      },
    };
    const hook = buildMockWebhook('whsec_test', report, new Date('2026-11-28T10:00:00Z'));
    const { 'X-Webhook-Timestamp': ts, 'X-Webhook-Signature': sig } = hook.headers;
    expect(verifyInboundSignature('whsec_test', ts!, Buffer.from(hook.raw), sig!)).toBe(true);
    expect(verifyInboundSignature('whsec_other', ts!, Buffer.from(hook.raw), sig!)).toBe(false);
    const outcome = toAnalysisOutcome(JSON.parse(hook.raw));
    expect(outcome).toMatchObject({
      status: 'COMPLETED',
      summary: { avgBalancePaise: '4230050', avgSalaryPaise: null, accountLast4: '9012' },
    });
    expect(JSON.stringify(outcome)).not.toContain('123456789012');
  });

  it('TEST-BANK-ADP-11 a report that is not a PDF is dropped and the summary is still returned', () => {
    const base = {
      reference: 'r',
      state: 'DONE',
      report: {
        accountNumber: '123456789012',
        from: '2026-01-01',
        to: '2026-06-30',
        averageBalance: '1.00',
        averageSalary: null,
        emiDebits: '0',
        bounces: 0,
        cashDepositPercent: 0,
      },
    };
    const notPdf = toAnalysisOutcome({
      ...base,
      reportPdf: Buffer.from('<html>not a pdf</html>').toString('base64'),
    });
    expect(notPdf).toMatchObject({ status: 'COMPLETED' });
    expect(notPdf).not.toHaveProperty('report');
    const pdf = toAnalysisOutcome({ ...base, reportPdf: Buffer.from('%PDF-1.4 x').toString('base64') });
    expect(pdf).toMatchObject({ status: 'COMPLETED', report: { fileName: 'bank-analysis-r.pdf' } });
  });

  it('TEST-BANK-ADP-09 toAnalysisOutcome refuses unrecognised reports and maps unknown vendor errors to UNRECOGNIZED_RESPONSE', () => {
    expect(toAnalysisOutcome(null)).toBeNull();
    expect(toAnalysisOutcome({ reference: 'r', state: 'DONE' })).toBeNull();
    expect(toAnalysisOutcome({ reference: 'r', state: 'WEIRD' })).toBeNull();
    expect(toAnalysisOutcome({ reference: 'r', state: 'ERROR', errorCode: 'SOMETHING' })).toEqual({
      status: 'FAILED',
      vendorReference: 'r',
      failureCode: 'UNRECOGNIZED_RESPONSE',
    });
    expect(rupeesToPaise('0.5')).toBe('50');
    expect(rupeesToPaise('9007199254740993.99')).toBe('900719925474099399');
  });

  it('TEST-BANK-ADP-10 BANKING.ANALYSE is a registered S3 BANKING capability served only by the simulated provider', () => {
    const d = STANDARD_CAPABILITY_DESCRIPTORS.find((x) => x.capability === BANKING_ANALYSE);
    expect(d).toMatchObject({
      category: 'BANKING',
      dataClassification: 'S3',
      supportedProviders: ['MOCK_BANKING'],
    });
  });
});
