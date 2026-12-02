// P4-16: a fraud vendor connection never serves production with a simulated provider or the development vault, and the simulated vendor never echoes
// the applicant's details. Same rules as integration-production-guard.spec.ts (P1-06), for the new capability. Synthetic data only.
import type { IntegrationConnection } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import type { IVaultPort } from '../src/modules/integrations/vault-port';

const TENANT = 'ten_demo_01';
const connection = (over: Partial<IntegrationConnection> = {}): IntegrationConnection => ({
  id: 'itc_01JFRAUDCHECK000000000001',
  tenantId: TENANT,
  provider: 'MOCK',
  capability: 'FRAUD.CHECK',
  environment: 'SANDBOX',
  credentialRef: `vault://tenants/${TENANT}/sandbox/fraud-vendor/credentials`,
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
const request = () => ({
  applicationRef: 'app_01JSYNTHETIC0000000001',
  customerName: 'Synthetic Person',
  mobile: '+919999900001',
  email: 'synthetic.person@example.test',
  pincode: '411001',
  productCategory: 'PL',
  requestedAmount: '300000.00',
  correlationId: 'corr_fraud_1',
});

describe('P4-16 fraud vendor production guards', () => {
  it('TEST-FRD-010 in production a simulated fraud vendor is refused before the vault is read or the adapter runs, for the runtime and for a PRODUCTION connection', async () => {
    for (const [nodeEnv, environment] of [
      ['production', 'SANDBOX'],
      ['production', 'PRODUCTION'],
      ['test', 'PRODUCTION'],
    ] as const) {
      const registry = new IntegrationRegistry(realVault, { nodeEnv: () => nodeEnv });
      const c = connection({
        environment,
        credentialRef: `vault://tenants/${TENANT}/${environment.toLowerCase()}/fraud-vendor/credentials`,
      });
      await expect(
        registry.executeOperation(c, 'FRAUD.CHECK', request(), { correlationId: 'c1' }),
        `${nodeEnv}/${environment}`,
      ).rejects.toThrow(/simulated and is not allowed in production/);
      expect(registry.unusableReason(c)).toMatch(/simulated/);
    }
  });

  it('TEST-FRD-011 the development vault never serves a production fraud vendor either, whatever the provider (the real adapter is registered)', async () => {
    const registry = new IntegrationRegistry(undefined, { nodeEnv: () => 'production' });
    expect(
      registry.unusableReason(connection({ provider: 'FRAUD_REST', environment: 'PRODUCTION' })),
    ).toMatch(/development vault/);
    expect(registry.unusableReason(connection({ provider: 'FRAUD_REST', environment: 'SANDBOX' }))).toMatch(
      /development vault/,
    );
    expect(registry.getAdapter('FRAUD_REST')?.supportedCapabilities).toEqual(['FRAUD.CHECK']);
  });

  it('TEST-FRD-012 outside production the simulated vendor answers the band it was configured with (LOW by default) and a count of signals, never text', async () => {
    const registry = new IntegrationRegistry(realVault, { nodeEnv: () => 'test' });
    const run = async (config: Record<string, unknown>) =>
      registry.executeOperation<unknown, { band: string; signalCount: number; reference: string }>(
        connection({ config }),
        'FRAUD.CHECK',
        request(),
        { correlationId: 'c2' },
      );
    expect((await run({})).data).toMatchObject({ band: 'LOW', signalCount: 0 });
    expect((await run({ simulatedFraudBand: 'MEDIUM' })).data).toMatchObject({
      band: 'MEDIUM',
      signalCount: 1,
    });
    const high = await run({ simulatedFraudBand: 'HIGH' });
    expect(high.success).toBe(true);
    expect(high.data).toMatchObject({ band: 'HIGH', signalCount: 3 });
    expect(high.data!.reference).toMatch(/^MOCK_FRAUD_[A-Za-z0-9_-]+$/);
  });

  it("TEST-FRD-013 the simulated vendor never echoes the applicant's name, mobile number or e-mail address", async () => {
    const registry = new IntegrationRegistry(realVault, { nodeEnv: () => 'test' });
    const input = request();
    const result = await registry.executeOperation(connection(), 'FRAUD.CHECK', input, {
      correlationId: 'c3',
    });
    // The answer holds a band, a count and a reference. The registry also puts a masked summary of the request in the call metadata: since the
    // lane close-out it masks a name, an e-mail address and a mobile number by key (TEST-INT-SAN-001 to 005), so even the whole result is free of them.
    const text = JSON.stringify(result);
    for (const secret of [input.customerName, input.mobile, input.email]) expect(text).not.toContain(secret);
    expect(result.metadata.maskedPayloadSummary).toContain('S*** P***');
    expect(JSON.stringify(result.data)).not.toContain('Synthetic');
    expect(Object.keys(result.data as object).sort()).toEqual(['band', 'reference', 'signalCount']);
  });
});
