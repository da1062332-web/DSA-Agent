// P4-11: the rules of the lender API connection form, and the sentences the card shows. Pure, no React. Synthetic values only.
import type { LenderApiConnectionResource } from '@dsa/contracts';
import { PutLenderApiConnectionSchema } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  canManage,
  canRead,
  connectionProblem,
  credentialsRefFor,
  draftFrom,
  syncFailed,
  syncLine,
  testSummary,
  toPutBody,
  webhookUrl,
  type ConnectionDraft,
} from './lender-api';

const TENANT = 'ten_demo_01';
const resource = (over: Partial<LenderApiConnectionResource> = {}): LenderApiConnectionResource => ({
  id: 'lac_1',
  lenderId: 'lnd_1',
  provider: 'LENDER_REST',
  environment: 'SANDBOX',
  credentialsRef: credentialsRefFor(TENANT, 'SANDBOX', 'lender-x'),
  config: { apiEndpoint: 'https://api.lender-x.example.test', timeoutMs: 8000, pollIntervalMinutes: 30 },
  statusMap: { Approved: 'SANCTIONED', 'In Process': 'UNDER_PROCESSING' },
  active: true,
  webhookPath: '/public/v1/lender-api/webhooks/lw_abcdefghijklmnopqrstuvwxyz',
  lastSyncAt: null,
  lastSyncOutcome: null,
  version: 3,
  ...over,
});
const valid = (over: Partial<ConnectionDraft> = {}): ConnectionDraft => ({
  ...draftFrom(resource(), TENANT),
  ...over,
});

describe('P4-11 banking partner API connection form', () => {
  it("TEST-LAC-WEB-001 a new connection starts switched off, in the sandbox, with the tenant's own credential reference and one empty status row", () => {
    const d = draftFrom(null, TENANT);
    expect(d).toMatchObject({
      provider: 'LENDER_REST',
      environment: 'SANDBOX',
      credentialsRef: `vault://tenants/${TENANT}/sandbox/lender/credentials`,
      active: false,
      rows: [{ word: '', status: '' }],
    });
    // Nothing to save yet: it cannot be switched on without a map, but it can be saved off with none.
    expect(connectionProblem(d, TENANT)).toBeNull();
    expect(
      connectionProblem({ ...d, active: true, apiEndpoint: 'https://api.lender-x.example.test' }, TENANT),
    ).toMatch(/status map/);
  });

  it('TEST-LAC-WEB-002 an existing connection is shown as it was saved, and the body sent back is exactly what the API schema accepts', () => {
    const r = resource();
    const draft = draftFrom(r, TENANT);
    expect(draft).toMatchObject({
      apiEndpoint: 'https://api.lender-x.example.test',
      timeoutMs: '8000',
      pollIntervalMinutes: '30',
      active: true,
    });
    expect(draft.rows).toEqual([
      { word: 'Approved', status: 'SANCTIONED' },
      { word: 'In Process', status: 'UNDER_PROCESSING' },
    ]);
    const body = toPutBody(draft);
    expect(body).toEqual({
      provider: 'LENDER_REST',
      environment: 'SANDBOX',
      credentialsRef: r.credentialsRef,
      config: { apiEndpoint: 'https://api.lender-x.example.test', timeoutMs: 8000, pollIntervalMinutes: 30 },
      statusMap: r.statusMap,
      active: true,
    });
    expect(PutLenderApiConnectionSchema.safeParse(body).success).toBe(true);
    // Blank optional fields are left out, and empty rows are not sent.
    const sparse = toPutBody(
      valid({
        timeoutMs: '',
        pollIntervalMinutes: '',
        rows: [
          { word: 'Approved', status: 'SANCTIONED' },
          { word: '', status: '' },
        ],
      }),
    );
    expect(sparse.config).toEqual({ apiEndpoint: 'https://api.lender-x.example.test' });
    expect(Object.keys(sparse.statusMap)).toEqual(['Approved']);
  });

  it('TEST-LAC-WEB-003 each rule says what is wrong in plain words, in the order a person fixes it', () => {
    const cases: Array<[Partial<ConnectionDraft>, RegExp]> = [
      [
        {
          provider: 'MOCK',
          environment: 'PRODUCTION',
          credentialsRef: credentialsRefFor(TENANT, 'PRODUCTION'),
        },
        /simulated banking partner/,
      ],
      [{ credentialsRef: credentialsRefFor('ten_other', 'SANDBOX') }, /your own/],
      [{ credentialsRef: credentialsRefFor(TENANT, 'PRODUCTION') }, /your own/],
      [{ credentialsRef: `vault://tenants/${TENANT}/sandbox/bad name/credentials` }, /must end with/],
      [{ apiEndpoint: 'http://api.lender-x.example.test' }, /https/],
      [{ apiEndpoint: '' }, /needs the banking partner API endpoint/],
      [{ timeoutMs: '50' }, /timeout/],
      [{ pollIntervalMinutes: '2' }, /polling interval/],
      [{ rows: [{ word: 'Approved', status: '' }] }, /needs both/],
      [{ rows: [{ word: '', status: 'SANCTIONED' }] }, /needs both/],
      [{ rows: [{ word: 'bad;word', status: 'SANCTIONED' }] }, /plain words/],
      [{ rows: [{ word: 'ABCDE1234F', status: 'SANCTIONED' }] }, /identity or account number/],
      [
        {
          rows: [
            { word: 'Approved', status: 'SANCTIONED' },
            { word: ' approved ', status: 'REJECTED' },
          ],
        },
        /listed twice/,
      ],
      [{ rows: [{ word: '', status: '' }] }, /status map/],
    ];
    for (const [over, expected] of cases) {
      expect(connectionProblem(valid(over), TENANT), JSON.stringify(over)).toMatch(expected);
    }
    expect(connectionProblem(valid(), TENANT)).toBeNull();
    // A simulated provider needs no endpoint, and may be switched on in the sandbox.
    expect(connectionProblem(valid({ provider: 'MOCK', apiEndpoint: '' }), TENANT)).toBeNull();
  });

  it('TEST-LAC-WEB-004 what the form accepts the API schema accepts, and the other way for the status words', () => {
    for (const rows of [
      [{ word: 'Approved', status: 'SANCTIONED' as const }],
      [
        { word: 'A2', status: 'REJECTED' as const },
        { word: '101', status: 'SANCTIONED' as const },
      ],
      [{ word: 'In Process', status: 'UNDER_PROCESSING' as const }],
    ]) {
      const d = valid({ rows });
      expect(connectionProblem(d, TENANT)).toBeNull();
      expect(PutLenderApiConnectionSchema.safeParse(toPutBody(d)).success).toBe(true);
    }
    for (const word of ['1234 5678 9012', 'ABCDE1234F', '1234567890', 'x'.repeat(61), 'a;b']) {
      const d = valid({ rows: [{ word, status: 'SANCTIONED' }] });
      expect(connectionProblem(d, TENANT), word).not.toBeNull();
      expect(PutLenderApiConnectionSchema.safeParse(toPutBody(d)).success, word).toBe(false);
    }
  });

  it('TEST-LAC-WEB-005 the last sync is said plainly, a failure is flagged, and the webhook address is whole', () => {
    const fmt = () => '1 Dec 2026, 10:05';
    expect(syncLine({ lastSyncAt: null, lastSyncOutcome: null })).toBe('Never synced.');
    expect(syncLine({ lastSyncAt: '2026-12-01T10:05:00Z', lastSyncOutcome: 'UPDATED' }, fmt)).toBe(
      'Last synced 1 Dec 2026, 10:05 (status updated).',
    );
    expect(syncLine({ lastSyncAt: '2026-12-01T10:05:00Z', lastSyncOutcome: 'FAILED' }, fmt)).toBe(
      'Last synced 1 Dec 2026, 10:05 (failed).',
    );
    expect(syncLine({ lastSyncAt: '2026-12-01T10:05:00Z', lastSyncOutcome: null }, fmt)).toBe(
      'Last synced 1 Dec 2026, 10:05.',
    );
    expect(syncFailed({ lastSyncOutcome: 'FAILED' })).toBe(true);
    expect(syncFailed({ lastSyncOutcome: 'TEST_FAILED' })).toBe(true);
    expect(syncFailed({ lastSyncOutcome: 'UPDATED' })).toBe(false);
    expect(syncFailed({ lastSyncOutcome: null })).toBe(false);
    expect(webhookUrl('https://api.dsa.example.test/', '/public/v1/lender-api/webhooks/lw_x')).toBe(
      'https://api.dsa.example.test/public/v1/lender-api/webhooks/lw_x',
    );
    expect(webhookUrl('https://api.dsa.example.test', '/public/v1/lender-api/webhooks/lw_x')).toBe(
      'https://api.dsa.example.test/public/v1/lender-api/webhooks/lw_x',
    );
  });

  it('TEST-LAC-WEB-006 reading needs integration.read (or manage), changing needs integration.manage, and the test answer is one sentence', () => {
    const can =
      (...codes: string[]) =>
      (code: string) =>
        codes.includes(code);
    expect(canRead(can('integration.read'))).toBe(true);
    expect(canRead(can('integration.manage'))).toBe(true);
    expect(canRead(can('lender.read'))).toBe(false);
    expect(canManage(can('integration.manage'))).toBe(true);
    expect(canManage(can('integration.read'))).toBe(false);
    expect(testSummary({ healthy: true, message: 'ok', latencyMs: 42 })).toBe(
      'The banking partner API answers (42 ms).',
    );
    expect(
      testSummary({ healthy: false, message: 'The banking partner API answered HTTP 503.', latencyMs: 9 }),
    ).toMatch(/did not pass the test: The banking partner API answered HTTP 503\./);
  });
});
