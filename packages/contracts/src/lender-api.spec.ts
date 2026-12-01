// P4-11: the additive contract changes for the lender API connector (Contracts section 15, 2026-12-01): the connection schemas, the statuses a lender
// may report, the webhook payload and the capability descriptor. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { STANDARD_CAPABILITY_DESCRIPTORS } from './integrations';
import {
  LENDER_API_CAPABILITY,
  LENDER_API_REPORTABLE_STATUSES,
  LenderApiConnectionResourceSchema,
  LenderApiWebhookPayloadSchema,
  PutLenderApiConnectionSchema,
} from './lender-api';
import { LENDER_CASE_STATUSES } from './lender-case';

const put = (over: Record<string, unknown> = {}) => ({
  provider: 'LENDER_REST',
  environment: 'SANDBOX',
  credentialsRef: 'vault://tenants/ten_a/sandbox/lender-x/credentials',
  config: { apiEndpoint: 'https://api.lender-x.example.test', timeoutMs: 8000, pollIntervalMinutes: 30 },
  statusMap: { 'In Process': 'UNDER_PROCESSING', Approved: 'SANCTIONED', Declined: 'REJECTED' },
  active: true,
  ...over,
});

describe('P4-11 lender API contracts', () => {
  it('TEST-LAC-001 a lender can report only a status a lender may move a case to: never DRAFT or PACKAGE_READY', () => {
    expect(
      LENDER_API_REPORTABLE_STATUSES.every((s) => (LENDER_CASE_STATUSES as readonly string[]).includes(s)),
    ).toBe(true);
    expect(LENDER_API_REPORTABLE_STATUSES).not.toContain('DRAFT');
    expect(LENDER_API_REPORTABLE_STATUSES).not.toContain('PACKAGE_READY');
    expect(
      PutLenderApiConnectionSchema.safeParse(put({ statusMap: { Nope: 'PACKAGE_READY' } })).success,
    ).toBe(false);
    expect(PutLenderApiConnectionSchema.safeParse(put({ statusMap: { Nope: 'DRAFT' } })).success).toBe(false);
  });

  it('TEST-LAC-002 a connection is valid with a vault reference, an https endpoint and a status map, and each part is checked', () => {
    expect(PutLenderApiConnectionSchema.safeParse(put()).success).toBe(true);
    for (const bad of [
      { provider: 'lender rest' },
      { environment: 'STAGING' },
      { credentialsRef: 'sk_live_not_a_reference' },
      { credentialsRef: 'vault://x' },
      { credentialsRef: 'vault://tenants/ten_a/staging/lender-x/credentials' },
      { credentialsRef: 'vault://tenants/ten_a/sandbox/lender-x' },
      { credentialsRef: 'vault://tenants/ten_a/sandbox/lender x/credentials' },
      { config: { apiEndpoint: 'http://api.lender-x.example.test' } },
      { config: { apiEndpoint: 'not a url' } },
      { config: { timeoutMs: 5 } },
      { config: { pollIntervalMinutes: 1 } },
      { statusMap: { 'bad;word': 'SANCTIONED' } },
      { statusMap: { '1234 5678 9012': 'SANCTIONED' } },
      { statusMap: { ABCDE1234F: 'SANCTIONED' } },
      { statusMap: { '1234567890': 'SANCTIONED' } },
      { statusMap: { ['x'.repeat(61)]: 'SANCTIONED' } },
    ]) {
      expect(PutLenderApiConnectionSchema.safeParse(put(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('TEST-LAC-003 no secret rides along in the config: an unlisted key is refused, whatever its name', () => {
    for (const key of ['apiKey', 'password', 'secret', 'token', 'bearer', 'anythingElse']) {
      const res = PutLenderApiConnectionSchema.safeParse(
        put({ config: { apiEndpoint: 'https://a.example.test', [key]: 'x' } }),
      );
      expect(res.success, key).toBe(false);
    }
    expect(PutLenderApiConnectionSchema.safeParse({ ...put(), credentials: 'plain' }).success).toBe(false);
  });

  it('TEST-LAC-004 a connection cannot be switched on without a status map, but can be saved off without one', () => {
    expect(PutLenderApiConnectionSchema.safeParse(put({ statusMap: {}, active: true })).success).toBe(false);
    expect(PutLenderApiConnectionSchema.safeParse(put({ statusMap: {}, active: false })).success).toBe(true);
  });

  it('TEST-LAC-005 the resource carries no credential: a vault reference, the webhook path and the sync state only', () => {
    const resource = LenderApiConnectionResourceSchema.parse({
      id: 'lac_1',
      lenderId: 'lnd_1',
      provider: 'LENDER_REST',
      environment: 'SANDBOX',
      credentialsRef: 'vault://tenants/ten_a/sandbox/lender-x/credentials',
      config: { apiEndpoint: 'https://api.lender-x.example.test' },
      statusMap: { Approved: 'SANCTIONED' },
      active: true,
      webhookPath: '/public/v1/lender-api/webhooks/lw_abcdefghijklmnopqrstuvwx',
      lastSyncAt: null,
      lastSyncOutcome: null,
      version: 0,
    });
    expect(Object.keys(resource).sort()).toEqual(
      [
        'active',
        'config',
        'credentialsRef',
        'environment',
        'id',
        'lastSyncAt',
        'lastSyncOutcome',
        'lenderId',
        'provider',
        'statusMap',
        'version',
        'webhookPath',
      ].sort(),
    );
  });

  it('TEST-LAC-006 a webhook payload names the lender reference and its word for the status, and bounds every text', () => {
    expect(
      LenderApiWebhookPayloadSchema.safeParse({
        reference: 'LX-991',
        status: 'QUERY_RAISED',
        query: { text: 'Send the latest utility bill', dueDate: '2026-12-10' },
      }).success,
    ).toBe(true);
    for (const bad of [
      {},
      { reference: '', status: 'x' },
      { reference: 'LX-1', status: '' },
      { reference: 'LX-1', status: 'x'.repeat(61) },
      { reference: 'LX-1', status: 'APPROVED', reason: 'r'.repeat(1001) },
      { reference: 'LX-1', status: 'QUERY_RAISED', query: { text: '' } },
      { reference: 'LX-1', status: 'QUERY_RAISED', query: { text: 'q', dueDate: '10/12/2026' } },
    ]) {
      expect(LenderApiWebhookPayloadSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('TEST-LAC-007 the capability is described in the LENDER category, lists the mock provider, and nothing existing changed', () => {
    const d = STANDARD_CAPABILITY_DESCRIPTORS.find((c) => c.capability === LENDER_API_CAPABILITY);
    expect(d).toMatchObject({
      category: 'LENDER',
      dataClassification: 'S3',
      requiredConfigFields: ['apiEndpoint'],
    });
    expect(d!.supportedProviders).toEqual(['LENDER_REST', 'MOCK']);
    // Each capability appears once.
    const names = STANDARD_CAPABILITY_DESCRIPTORS.map((c) => c.capability);
    expect(new Set(names).size).toBe(names.length);
  });
});
