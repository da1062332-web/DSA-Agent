// The production guard, swept over every capability the platform describes (integrations lane close-out). For every provider a descriptor names:
// a simulated provider and the development vault are refused in production and for a PRODUCTION connection, before the vault is read; a real provider
// is refused only for the development vault; every simulated adapter answers without echoing what it was given; and every real adapter, with a vendor that
// fails, says nothing of what it was given or what the vendor sent. The descriptors' promises are also compared with the adapters that exist: a provider
// a descriptor names that has no adapter yet is a known gap, listed here by name, so a new gap fails this file and a closed one asks for the list to shrink.
// Synthetic values only.
import {
  STANDARD_CAPABILITY_DESCRIPTORS,
  type IntegrationConnection,
  type IntegrationEnvironment,
} from '@dsa/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { BaseAdapter } from '../src/modules/integrations/adapter';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { BureauAdapter } from '../src/modules/integrations/providers/bureau-adapter';
import { DigiLockerAdapter } from '../src/modules/integrations/providers/digilocker-adapter';
import { FraudRestAdapter } from '../src/modules/integrations/providers/fraud-rest-adapter';
import { GoogleVisionAdapter } from '../src/modules/integrations/providers/google-vision-adapter';
import { KarzaAdapter } from '../src/modules/integrations/providers/karza-adapter';
import { LenderRestAdapter } from '../src/modules/integrations/providers/lender-rest-adapter';
import { ResendAdapter } from '../src/modules/integrations/providers/resend-adapter';
import { TwilioAdapter } from '../src/modules/integrations/providers/twilio-adapter';
import { normalizeExternalError } from '../src/modules/integrations/adapter';
import { DevelopmentVaultAdapter, type IVaultPort } from '../src/modules/integrations/vault-port';

const TENANT = 'ten_demo_01';
/** Descriptors name these providers, and no adapter for them exists yet: the first vendor of each is still to be chosen or built. */
const KNOWN_GAPS = ['CLAMAV', 'SETU', 'SUREPASS'];

const CANARY = {
  body: 'CANARY-MESSAGE-TEXT-7731',
  to: '+919999900001',
  email: 'canary.person@example.test',
  name: 'Canary Person',
  pan: 'ZZZZZ9999Z',
  idNumber: 'ZZZZZ9999Z',
  accountNumber: '123456789012345',
  fileBase64: Buffer.from('CANARY-FILE-BYTES '.repeat(60)).toString('base64'),
  authorizationRef: 'CANARY-AUTHORIZATION-REF',
  applicationRef: 'app_01JCANARY0000000000001',
  caseReference: 'lcs_01JCANARY0000000000001',
  customerName: 'Canary Person',
  mobile: '+919999900001',
  productCategory: 'PL',
  requestedAmount: '300000.00',
  correlationId: 'corr_sweep_1',
};
const SECRETS = [
  CANARY.body,
  CANARY.to,
  CANARY.email,
  CANARY.name,
  CANARY.pan,
  CANARY.accountNumber,
  CANARY.fileBase64,
  CANARY.authorizationRef,
];

const realVault: IVaultPort = { resolveSecret: vi.fn(async () => ({ apiKey: 'sweep-key-0001' })) };

const connection = (
  provider: string,
  capability: string,
  environment: IntegrationEnvironment,
): IntegrationConnection => ({
  id: 'itc_01JSWEEP0000000000000001',
  tenantId: TENANT,
  provider,
  capability,
  environment,
  credentialRef: `vault://tenants/${TENANT}/${environment.toLowerCase()}/sweep/credentials`,
  config: {},
  status: 'ACTIVE',
  health: null,
  lockVersion: 0,
  createdAt: '2026-12-02T00:00:00.000Z',
  createdBy: 'usr_system',
  updatedAt: '2026-12-02T00:00:00.000Z',
  updatedBy: 'usr_system',
});

const pairs = STANDARD_CAPABILITY_DESCRIPTORS.flatMap((d) =>
  d.supportedProviders.map((provider) => ({ capability: d.capability, provider })),
);
const registryFor = (nodeEnv: string, vault?: IVaultPort) =>
  new IntegrationRegistry(vault, { nodeEnv: () => nodeEnv });
const adapterOf = (registry: IntegrationRegistry, provider: string): BaseAdapter | undefined =>
  registry.getAdapter(provider);

describe('integration guard sweep: what the descriptors promise and what exists', () => {
  it('TEST-INT-SWEEP-001 every provider a descriptor names has an adapter that supports that capability, except the known gaps listed here', () => {
    const registry = registryFor('test', realVault);
    const missing = new Set<string>();
    for (const { capability, provider } of pairs) {
      const adapter = adapterOf(registry, provider);
      if (!adapter) {
        missing.add(provider);
        continue;
      }
      expect(adapter.supportedCapabilities, `${provider} supports ${capability}`).toContain(capability);
    }
    expect([...missing].sort()).toEqual(KNOWN_GAPS);
  });

  it('TEST-INT-SWEEP-002 every capability an adapter claims has a descriptor that names that adapter, so nothing is served that the catalogue does not list', () => {
    const registry = registryFor('test', realVault);
    for (const provider of new Set(pairs.map((p) => p.provider))) {
      const adapter = adapterOf(registry, provider);
      if (!adapter) continue;
      for (const capability of adapter.supportedCapabilities) {
        const descriptor = STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === capability);
        expect(descriptor, `${provider} claims ${capability}`).toBeDefined();
        expect(descriptor!.supportedProviders, `${capability} names ${provider}`).toContain(provider);
      }
    }
  });
});

describe('integration guard sweep: production', () => {
  it('TEST-INT-SWEEP-010 a simulated provider is refused in production and for a PRODUCTION connection, for every capability, before the vault is read or the adapter runs', async () => {
    for (const [nodeEnv, environment] of [
      ['production', 'SANDBOX'],
      ['production', 'PRODUCTION'],
      ['test', 'PRODUCTION'],
    ] as const) {
      const registry = registryFor(nodeEnv, realVault);
      for (const { capability, provider } of pairs) {
        const adapter = adapterOf(registry, provider);
        if (!adapter || !registry.isSimulated(adapter)) continue;
        const c = connection(provider, capability, environment);
        expect(registry.unusableReason(c), `${nodeEnv}/${environment} ${provider} ${capability}`).toMatch(
          /simulated/,
        );
        vi.mocked(realVault.resolveSecret).mockClear();
        await expect(
          registry.executeOperation(c, capability, { ...CANARY }, { correlationId: 'c' }),
        ).rejects.toThrow(/simulated and is not allowed in production/);
        expect(realVault.resolveSecret).not.toHaveBeenCalled();
      }
    }
  });

  it('TEST-INT-SWEEP-011 the development vault serves no provider in production or for a PRODUCTION connection: not the simulated ones, not the real ones', () => {
    for (const [nodeEnv, environment] of [
      ['production', 'SANDBOX'],
      ['production', 'PRODUCTION'],
      ['test', 'PRODUCTION'],
    ] as const) {
      const registry = registryFor(nodeEnv);
      for (const { capability, provider } of pairs) {
        const adapter = adapterOf(registry, provider);
        if (!adapter) continue;
        expect(
          registry.unusableReason(connection(provider, capability, environment)),
          `${nodeEnv}/${environment} ${provider} ${capability}`,
        ).toBeTruthy();
      }
    }
  });

  it('TEST-INT-SWEEP-012 a real provider with a real vault is served in production; only the simulated ones and the development vault are refused', () => {
    const registry = registryFor('production', realVault);
    let served = 0;
    for (const { capability, provider } of pairs) {
      const adapter = adapterOf(registry, provider);
      if (!adapter) continue;
      const reason = registry.unusableReason(connection(provider, capability, 'PRODUCTION'));
      if (registry.isSimulated(adapter)) expect(reason, `${provider} ${capability}`).toMatch(/simulated/);
      else {
        expect(reason, `${provider} ${capability}`).toBeNull();
        served += 1;
      }
    }
    expect(served).toBeGreaterThan(8);
  });

  it('TEST-INT-SWEEP-013 every adapter that invents its answers declares itself simulated, so the guard can see it', () => {
    const registry = registryFor('test', realVault);
    for (const provider of ['MOCK', 'MOCK_BANKING']) {
      const adapter = adapterOf(registry, provider)!;
      expect(registry.isSimulated(adapter), provider).toBe(true);
    }
    for (const provider of [
      'TWILIO',
      'RESEND',
      'KARZA',
      'CRIF',
      'GOOGLE_VISION',
      'DIGILOCKER',
      'LENDER_REST',
      'FRAUD_REST',
    ]) {
      expect(registry.isSimulated(adapterOf(registry, provider)!), provider).toBe(false);
    }
  });
});

describe('integration guard sweep: nothing is echoed', () => {
  it('TEST-INT-SWEEP-020 every simulated adapter answers every capability it claims without any value it was given, in its data or its error', async () => {
    const registry = registryFor('test', realVault);
    for (const { capability, provider } of pairs) {
      const adapter = adapterOf(registry, provider);
      if (!adapter || !registry.isSimulated(adapter)) continue;
      const result = await registry.executeOperation(
        connection(provider, capability, 'SANDBOX'),
        capability,
        { ...CANARY },
        { correlationId: 'c' },
      );
      const shown = JSON.stringify({ data: result.data, error: result.error });
      for (const secret of SECRETS)
        expect(shown, `${provider} ${capability} echoes ${secret}`).not.toContain(secret);
      // The call-log summary is masked: no message text, name, e-mail address, PAN, mobile number, account number, file or authorization.
      const summary = result.metadata.maskedPayloadSummary ?? '';
      for (const secret of [
        CANARY.body,
        CANARY.email,
        CANARY.name,
        CANARY.pan,
        CANARY.to,
        CANARY.accountNumber,
        CANARY.fileBase64,
        CANARY.authorizationRef,
      ]) {
        expect(summary, `${provider} ${capability} summary holds ${secret}`).not.toContain(secret);
      }
    }
  });

  it('TEST-INT-SWEEP-021 every real adapter, asked for each capability it serves while its vendor fails with a body that repeats the request, returns no value from the request or from the vendor', async () => {
    const vendorBody = JSON.stringify({
      message: CANARY.body,
      echo: { ...CANARY },
      error: 'CANARY-VENDOR-TEXT',
    });
    const fetchImpl = async () => ({ status: 500, text: async () => vendorBody }) as never;
    const adapters: BaseAdapter[] = [
      new TwilioAdapter({ fetchImpl }),
      new ResendAdapter({ fetchImpl }),
      new KarzaAdapter({ fetchImpl, sleep: async () => undefined, retryDelayMs: 0 }),
      new BureauAdapter({ fetchImpl, sleep: async () => undefined, retryDelayMs: 0 }),
      new GoogleVisionAdapter({ fetchImpl }),
      new DigiLockerAdapter({ fetchImpl }),
      new LenderRestAdapter({ fetchImpl }),
      new FraudRestAdapter({ fetchImpl }),
    ];
    const config = {
      apiEndpoint: 'https://api.vendor.example.test',
      accountSid: 'ACsweep',
      fromNumber: '+15550000001',
      fromEmail: 'noreply@example.test',
    };
    const credentials = {
      apiKey: 'sweep-key-0001',
      apiSecret: 'sweep-secret-0001',
      authToken: 'sweep-token-0001',
    };
    let calls = 0;
    for (const adapter of adapters) {
      for (const capability of adapter.supportedCapabilities) {
        const result = await adapter
          .execute(capability, { ...CANARY, kind: 'PUSH_CASE' }, config, credentials as never, {
            correlationId: 'corr_sweep_1',
            tenantId: TENANT,
            environment: 'SANDBOX',
          })
          .catch((error: unknown) => ({ success: false, thrown: String(error) }));
        calls += 1;
        const shown = JSON.stringify(result);
        for (const secret of [
          ...SECRETS,
          'CANARY-VENDOR-TEXT',
          'sweep-key-0001',
          'sweep-secret-0001',
          'sweep-token-0001',
        ]) {
          expect(shown, `${adapter.providerId} ${capability} repeats ${secret}`).not.toContain(secret);
        }
        expect(
          JSON.parse(shown).success,
          `${adapter.providerId} ${capability} must not succeed on a failing vendor`,
        ).not.toBe(true);
      }
    }
    expect(calls).toBeGreaterThan(8);
  });

  it('TEST-INT-SWEEP-030 a real SMS provider never invents a success: anything but a SEND_SMS request is refused in every environment', async () => {
    const adapter = new TwilioAdapter({
      fetchImpl: async () => ({ status: 201, text: async () => '{}' }) as never,
    });
    for (const environment of ['SANDBOX', 'PRODUCTION'] as const) {
      const result = await adapter.execute(
        'MESSAGING.SMS',
        { to: CANARY.to, message: CANARY.body },
        { accountSid: 'ACsweep' } as never,
        { accountSid: 'ACsweep', authToken: 'sweep-token-0001' },
        { correlationId: 'corr_sweep_2', tenantId: TENANT, environment },
      );
      expect(result.success, environment).toBe(false);
      expect(result.error?.code).toBe('VALIDATION_ERROR');
      expect(JSON.stringify(result)).not.toContain(CANARY.body);
      expect(JSON.stringify(result)).not.toContain(CANARY.to);
    }
  });

  it('TEST-INT-SWEEP-031 the simulated provider serves every capability its descriptor names it for, including e-mail', () => {
    const registry = registryFor('test', realVault);
    const mock = adapterOf(registry, 'MOCK')!;
    for (const d of STANDARD_CAPABILITY_DESCRIPTORS.filter((x) => x.supportedProviders.includes('MOCK'))) {
      expect(mock.supportedCapabilities, d.capability).toContain(d.capability);
    }
  });

  it('TEST-INT-SWEEP-032 an error about a credential reference or a rejected request carries no tenant id, no reference and no text of the vendor', async () => {
    const vault = new DevelopmentVaultAdapter();
    const foreign = await vault
      .resolveSecret('ten_a', 'vault://tenants/ten_b/sandbox/twilio/credentials')
      .catch((e: Error) => e.message);
    expect(foreign).toBe('The credential reference does not belong to your company.');
    const malformed = await vault
      .resolveSecret('ten_a', 'sk_live_plaintext_key_123')
      .catch((e: Error) => e.message);
    expect(malformed).not.toContain('sk_live_plaintext_key_123');
    const rejected = normalizeExternalError(
      new Error('400 validation failed for mobile +919999900001 and PAN ZZZZZ9999Z'),
    );
    expect(rejected.code).toBe('VALIDATION_ERROR');
    expect(rejected.message).toBe('External provider rejected the request as invalid.');
  });
});
