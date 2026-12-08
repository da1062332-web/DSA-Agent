// F-08 TEST-AA-U and TEST-AA-MIG: the simulated Account Aggregator adapter (BANKING.AA_CONSENT), its callback mapping, the contracts, and the
// static checks of migration 0179. Owner: Vaibhav (built by Bhushan). No database, no network. The behaviour against a database is in
// aa-consent.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  AA_MAX_RANGE_DAYS,
  CONSENT_PURPOSES,
  CreateAaConsentRequestSchema,
  DOMAIN_EVENT_TYPES,
  STANDARD_CAPABILITY_DESCRIPTORS,
  type IntegrationConnection,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import type { AdapterCallContext } from '../src/modules/integrations/adapter';
import { storedWebhookPayload } from '../src/modules/integrations/inbound-webhooks';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import {
  BANKING_AA_CONSENT,
  MockAaAdapter,
  toAaConsentEvent,
  type MockAaConfig,
} from '../src/modules/integrations/providers/mock-aa-adapter';

const ctx: AdapterCallContext = {
  correlationId: 'cor_aa_1',
  tenantId: 'ten_demo_01',
  environment: 'SANDBOX',
};
const create = {
  action: 'CREATE_CONSENT',
  requestId: 'aac_01',
  customerMobile: '+919800000001',
  rangeFrom: '2026-05-01',
  rangeTo: '2026-10-31',
  expiresAt: '2026-12-15T00:00:00.000Z',
};
const run = (input: unknown, config: MockAaConfig = {}, nodeEnv = 'test', meta = ctx) =>
  new MockAaAdapter(() => nodeEnv).execute<unknown, Record<string, unknown>>(
    BANKING_AA_CONSENT,
    input,
    config,
    {},
    meta,
  );

const connection = (over: Partial<IntegrationConnection> = {}): IntegrationConnection => ({
  id: 'itc_01JAA000000000000000000001',
  tenantId: 'ten_demo_01',
  provider: 'MOCK_AA',
  capability: BANKING_AA_CONSENT,
  environment: 'SANDBOX',
  credentialRef: 'vault://tenants/ten_demo_01/sandbox/mock_aa/credentials',
  config: {},
  status: 'ACTIVE',
  health: null,
  lockVersion: 1,
  createdAt: '2026-12-08T00:00:00.000Z',
  createdBy: 'usr_system',
  updatedAt: '2026-12-08T00:00:00.000Z',
  updatedBy: 'usr_system',
  ...over,
});

describe('F-08 mock Account Aggregator adapter (BANKING.AA_CONSENT)', () => {
  it('TEST-AA-U01 create returns a consent handle that is stable for the same request and tenant, and never echoes the mobile', async () => {
    const a = await run(create);
    const b = await run(create);
    expect(a.success).toBe(true);
    expect(a.data).toEqual({ vendorRef: expect.stringMatching(/^maa_[0-9a-f]{24}$/) });
    expect(b.data!.vendorRef).toBe(a.data!.vendorRef);
    expect((await run(create, {}, 'test', { ...ctx, tenantId: 'ten_other' })).data!.vendorRef).not.toBe(
      a.data!.vendorRef,
    );
    expect(JSON.stringify(a)).not.toContain('9800000001');
  });

  it('TEST-AA-U02 fetch returns a SUBMITTED analysis reference; poll maps through the P4-15 mapping (last four digits only)', async () => {
    const f = await run({ action: 'FETCH', vendorRef: 'maa_x', analysisId: 'bsa_1' });
    expect(f.data).toEqual({
      status: 'SUBMITTED',
      vendorReference: expect.stringMatching(/^mfi_[0-9a-f]{24}$/),
    });
    const p = await run({ action: 'POLL', vendorReference: String(f.data!.vendorReference) });
    expect(p.data).toMatchObject({ status: 'COMPLETED', summary: { accountLast4: '4567' } });
    expect(JSON.stringify(p.data)).not.toContain('000011114567');
    expect((await run({ action: 'POLL', vendorReference: 'x' }, { pollResult: 'GARBLED' })).success).toBe(
      false,
    );
  });

  it('TEST-AA-U03 the mock is refused in production: on its own, for a PRODUCTION connection, and by the registry', async () => {
    const own = await run(create, {}, 'production');
    expect(own.success).toBe(false);
    expect(own.error?.code).toBe('INTERNAL_ERROR');
    expect((await run(create, {}, 'test', { ...ctx, environment: 'PRODUCTION' })).success).toBe(false);
    expect((await new MockAaAdapter(() => 'production').checkHealth({}, {})).healthy).toBe(false);
    const registry = new IntegrationRegistry(undefined, { nodeEnv: () => 'production' });
    await expect(
      registry.executeOperation(connection(), BANKING_AA_CONSENT, create, { correlationId: 'c' }),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
    expect(new IntegrationRegistry().unusableReason(connection({ environment: 'PRODUCTION' }))).toMatch(
      /simulated/,
    );
  });

  it('TEST-AA-U04 bad input and provider errors are failures, never a handle; a timeout is retryable', async () => {
    expect((await run({ ...create, customerMobile: 'not-a-number' })).success).toBe(false);
    expect((await run({ action: 'DELETE' })).success).toBe(false);
    const t = await run(create, { simulateError: 'TIMEOUT' });
    expect(t.success).toBe(false);
    expect(t.error?.retryable).toBe(true);
    expect((await run(create, { simulateError: 'BAD_REQUEST' })).error?.retryable).toBe(false);
    const other = await new MockAaAdapter(() => 'test').execute('BANKING.ANALYSE', create, {}, {}, ctx);
    expect(other.success).toBe(false);
  });

  it('TEST-AA-U05 a callback maps to a status: ACTIVE approves, REVOKED and EXPIRED expire, PAUSED and anything else are unrecognised', () => {
    expect(toAaConsentEvent({ consentHandle: 'maa_1', consentStatus: 'ACTIVE' })).toEqual({
      vendorRef: 'maa_1',
      status: 'APPROVED',
    });
    expect(toAaConsentEvent({ consentHandle: 'maa_1', consentStatus: 'REJECTED' })?.status).toBe('REJECTED');
    expect(toAaConsentEvent({ consentHandle: 'maa_1', consentStatus: 'REVOKED' })?.status).toBe('EXPIRED');
    expect(toAaConsentEvent({ consentHandle: 'maa_1', consentStatus: 'EXPIRED' })?.status).toBe('EXPIRED');
    expect(toAaConsentEvent({ consentHandle: 'maa_1', consentStatus: 'PENDING' })?.status).toBe('PENDING');
    expect(toAaConsentEvent({ consentHandle: 'maa_1', consentStatus: 'PAUSED' })).toBeNull();
    expect(toAaConsentEvent({ consentHandle: 'maa_1', consentStatus: 'WHATEVER' })).toBeNull();
    expect(toAaConsentEvent(null)).toBeNull();
    // The callback is stored masked like any provider's, and the mapping still reads it.
    const stored = storedWebhookPayload('mock_aa', { consentHandle: 'maa_1', consentStatus: 'ACTIVE' });
    expect(toAaConsentEvent(stored)).toEqual({ vendorRef: 'maa_1', status: 'APPROVED' });
  });

  it('TEST-AA-U06 the contracts: the purpose, the capability (simulated provider only), the events and the period rule', () => {
    expect(CONSENT_PURPOSES).toContain('BANK_STATEMENT_AA');
    const d = STANDARD_CAPABILITY_DESCRIPTORS.find((c) => c.capability === BANKING_AA_CONSENT);
    expect(d?.supportedProviders).toEqual(['MOCK_AA']);
    expect(DOMAIN_EVENT_TYPES).toEqual(
      expect.arrayContaining([
        'aa_consent.requested',
        'aa_consent.approved',
        'aa_consent.rejected',
        'aa_consent.expired',
      ]),
    );
    expect(
      CreateAaConsentRequestSchema.safeParse({ rangeFrom: '2026-05-01', rangeTo: '2026-10-31' }).success,
    ).toBe(true);
    expect(
      CreateAaConsentRequestSchema.safeParse({ rangeFrom: '2026-10-31', rangeTo: '2026-05-01' }).success,
    ).toBe(false);
    expect(
      CreateAaConsentRequestSchema.safeParse({ rangeFrom: '2024-10-29', rangeTo: '2026-10-31' }).success,
    ).toBe(false);
    expect(
      CreateAaConsentRequestSchema.safeParse({ rangeFrom: '2024-10-30', rangeTo: '2026-10-31' }).success,
    ).toBe(true);
    expect(
      CreateAaConsentRequestSchema.safeParse({ rangeFrom: '2026-05-01', rangeTo: '2026-10-31', x: 1 })
        .success,
    ).toBe(false);
    expect(AA_MAX_RANGE_DAYS).toBe(731);
  });
});

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M179 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000179_'))!;
const code = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');

describe('F-08 migration 0179 (static)', () => {
  const sql = code(readFileSync(path.join(MIGRATIONS, M179), 'utf8'));

  it('TEST-AA-MIG-01 the table keeps only the handle, status, period and dates; RLS through enable_tenant_rls; no DELETE grant', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS aa_consent_request/);
    expect(sql).toMatch(/status IN \('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'\)/);
    expect(sql).toMatch(/CALL enable_tenant_rls\('aa_consent_request'\)/);
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE ON aa_consent_request TO dsa_app;/);
    expect(sql).not.toMatch(/GRANT[^;]*DELETE/);
    expect(sql).not.toMatch(/account_number|mobile|vua/i);
  });

  it('TEST-AA-MIG-02 the purpose is appended from the current list (never a fixed list), and the analysis source rule replaces 0106 by definition', () => {
    expect(sql).toMatch(/regexp_matches\(v_def/);
    expect(sql).toMatch(/v_values \|\| 'BANK_STATEMENT_AA'::text/);
    expect(sql).not.toMatch(/CHECK \(purpose IN \('CONTACT'/);
    expect(sql).toMatch(/LIKE '%cardinality\(document_version_ids\)%'/);
    expect(sql).toMatch(/bank_statement_analysis_source_check/);
    expect(readFileSync(path.join(ROOT, 'tools/sql/0179/verify.sql'), 'utf8')).toMatch(/BANK_STATEMENT_AA/);
    expect(readFileSync(path.join(ROOT, 'tools/sql/0179/rollback.sql'), 'utf8')).toMatch(
      /Refusing to roll back 0179/,
    );
  });
});
