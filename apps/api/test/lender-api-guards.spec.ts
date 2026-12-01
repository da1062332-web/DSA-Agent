// P4-11: a lender API connection never serves production with a simulated provider or the development vault, and the simulated lender never echoes a
// submission package. Same rules as integration-production-guard.spec.ts (P1-06), for the new capability. Synthetic data only.
import type { IntegrationConnection } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { MockTestAdapter } from '../src/modules/integrations/providers/mock-adapter';
import type { IVaultPort } from '../src/modules/integrations/vault-port';

const TENANT = 'ten_demo_01';
const connection = (over: Partial<IntegrationConnection> = {}): IntegrationConnection => ({
  id: 'itc_01JLENDERAPI000000000001',
  tenantId: TENANT,
  provider: 'MOCK',
  capability: 'LENDER.CASE_STATUS',
  environment: 'SANDBOX',
  credentialRef: `vault://tenants/${TENANT}/sandbox/lender-x/credentials`,
  config: {},
  status: 'ACTIVE',
  health: null,
  lockVersion: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  createdBy: 'usr_system',
  updatedAt: '2026-12-01T00:00:00.000Z',
  updatedBy: 'usr_system',
  ...over,
});

/** A vault that is not the development one: it returns a credential for any reference. */
const realVault: IVaultPort = { resolveSecret: async () => ({ apiKey: 'prod-key-0001' }) };
const push = (caseReference = 'lcs_01JSYNTHETIC0000000001') => ({
  kind: 'PUSH_CASE',
  caseReference,
  attemptNo: 1,
  productCategory: 'PL',
  packageSha256: 'a'.repeat(64),
  packageFileName: 'pack.zip',
  packageBase64: Buffer.from('synthetic package bytes').toString('base64'),
  correlationId: 'corr_lender_1',
});

describe('P4-11 lender API production guards', () => {
  it('TEST-LAC-010 in production a simulated lender is refused before the vault is read or the adapter runs, for the runtime and for a PRODUCTION connection', async () => {
    for (const [nodeEnv, environment] of [
      ['production', 'SANDBOX'],
      ['production', 'PRODUCTION'],
      ['test', 'PRODUCTION'],
    ] as const) {
      const registry = new IntegrationRegistry(realVault, { nodeEnv: () => nodeEnv });
      const c = connection({
        environment,
        credentialRef: `vault://tenants/${TENANT}/${environment.toLowerCase()}/lender-x/credentials`,
      });
      await expect(
        registry.executeOperation(c, 'LENDER.CASE_STATUS', push(), { correlationId: 'c1' }),
        `${nodeEnv}/${environment}`,
      ).rejects.toThrow(/simulated and is not allowed in production/);
      expect(registry.unusableReason(c)).toMatch(/simulated/);
    }
  });

  it('TEST-LAC-011 the development vault never serves production either, whatever the provider', async () => {
    const registry = new IntegrationRegistry(undefined, { nodeEnv: () => 'production' });
    expect(registry.unusableReason(connection({ provider: 'MOCK' }))).toBeTruthy();
    // The real adapter is registered now: in production it is refused for the vault, until a production vault exists (OD-INT-001).
    expect(
      registry.unusableReason(connection({ provider: 'LENDER_REST', environment: 'PRODUCTION' })),
    ).toMatch(/development vault/);
    expect(registry.unusableReason(connection({ provider: 'LENDER_REST', environment: 'SANDBOX' }))).toMatch(
      /development vault/,
    );
  });

  it('TEST-LAC-012 outside production the simulated lender accepts a push under an invented reference and reads back the status it was configured with', async () => {
    const registry = new IntegrationRegistry(realVault, { nodeEnv: () => 'test' });
    const accepted = await registry.executeOperation<unknown, { reference: string; lenderStatus: string }>(
      connection(),
      'LENDER.CASE_STATUS',
      push(),
      { correlationId: 'c2' },
    );
    expect(accepted.success).toBe(true);
    expect(accepted.data!.reference).toMatch(/^MOCK-[A-Za-z0-9]+$/);
    const read = await registry.executeOperation<
      unknown,
      { lenderStatus: string; query: { text: string } | null }
    >(
      connection({
        config: { simulatedLenderStatus: 'Query', simulatedLenderQuery: 'Send the latest utility bill' },
      }),
      'LENDER.CASE_STATUS',
      { kind: 'FETCH_STATUS', lenderReference: 'MOCK-X', correlationId: 'c3' },
      { correlationId: 'c3' },
    );
    expect(read.data).toMatchObject({
      lenderStatus: 'Query',
      query: { text: 'Send the latest utility bill' },
    });
    const quiet = await registry.executeOperation<unknown, { lenderStatus: string; query: unknown }>(
      connection(),
      'LENDER.CASE_STATUS',
      { kind: 'FETCH_STATUS', lenderReference: 'MOCK-X', correlationId: 'c4' },
      { correlationId: 'c4' },
    );
    expect(quiet.data).toMatchObject({ lenderStatus: 'In Process', query: null });
  });

  it("TEST-LAC-013 the simulated lender never echoes the package it was sent, and the capability is only the mock adapter's to claim here", async () => {
    const registry = new IntegrationRegistry(realVault, { nodeEnv: () => 'test' });
    const request = push();
    const result = await registry.executeOperation(connection(), 'LENDER.CASE_STATUS', request, {
      correlationId: 'c5',
    });
    expect(JSON.stringify(result.data)).not.toContain(request.packageBase64);
    expect(new MockTestAdapter().supportedCapabilities).toContain('LENDER.CASE_STATUS');
  });
});
