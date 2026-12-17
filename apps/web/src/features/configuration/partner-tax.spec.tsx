// TEST-PTX-UI: the Partner tax tab on Configuration, the four settings a partner payout needs (F-01). Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
  }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));
vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

import * as useMeModule from '../../api/useMe';
import { PartnerTaxPanel } from './PartnerTaxPanel';
import {
  parsePartnerTaxInput,
  partnerTaxChanges,
  partnerTaxFieldError,
  partnerTaxReady,
  savedPartnerTax,
  type EffectiveTaxSetting,
} from './partner-tax-model';

const KEYS = {
  tdsRateBps: 'finance.tdsRateBps',
  tdsThresholdRupees: 'finance.tdsThresholdRupees',
  tdsNoPanRateBps: 'finance.tdsNoPanRateBps',
  gstRateBps: 'finance.partnerGstRateBps',
} as const;

/** The four rows as GET /v1/settings/effective returns them for a tenant that saved all of them. */
const allSaved = (version = 1): EffectiveTaxSetting[] => [
  { key: KEYS.tdsRateBps, value: 200, origin: { scopeType: 'TENANT' }, tenantVersion: version },
  { key: KEYS.tdsThresholdRupees, value: 20000, origin: { scopeType: 'TENANT' }, tenantVersion: version },
  { key: KEYS.tdsNoPanRateBps, value: 2000, origin: { scopeType: 'TENANT' }, tenantVersion: version },
  { key: KEYS.gstRateBps, value: 1800, origin: { scopeType: 'TENANT' }, tenantVersion: version },
];

/** The same keys as the API returns them for a tenant that saved none: no value, from the platform. */
const noneSaved = (): EffectiveTaxSetting[] =>
  Object.values(KEYS).map((key) => ({
    key,
    value: null,
    origin: { scopeType: 'PLATFORM' },
    tenantVersion: 0,
  }));

function render(codes: string[], settings?: EffectiveTaxSetting[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_test',
      tenantId: 'ten_test',
      email: 'user@example.com',
      displayName: 'Test User',
      primaryBranchId: 'br_pune',
      queueIds: [],
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      mfaVerifiedAt: null,
    },
    isLoading: false,
    isError: false,
  } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (settings) qc.setQueryData(['settings', 'effective'], settings);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <PartnerTaxPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-PTX-UI partner tax settings', () => {
  it('TEST-PTX-UI-01 a percentage is stored in basis points, a threshold in whole rupees, and anything else is refused', () => {
    expect(parsePartnerTaxInput('percent', '2')).toBe(200);
    expect(parsePartnerTaxInput('percent', '18')).toBe(1800);
    expect(parsePartnerTaxInput('percent', '2.5')).toBe(250);
    expect(parsePartnerTaxInput('percent', '2.35')).toBe(235);
    expect(parsePartnerTaxInput('percent', '0')).toBe(0);
    expect(parsePartnerTaxInput('percent', '100')).toBe(10_000);
    for (const bad of ['', ' ', 'abc', '-1', '2.555', '100.01', '101', '1e2', '2%']) {
      expect(parsePartnerTaxInput('percent', bad), `percent ${JSON.stringify(bad)}`).toBeNull();
    }
    expect(parsePartnerTaxInput('rupees', '20000')).toBe(20000);
    expect(parsePartnerTaxInput('rupees', '20,000')).toBe(20000);
    expect(parsePartnerTaxInput('rupees', '100000000')).toBe(100_000_000);
    for (const bad of ['', '1.5', '-5', '100000001', 'x', '₹20000']) {
      expect(parsePartnerTaxInput('rupees', bad), `rupees ${JSON.stringify(bad)}`).toBeNull();
    }
    expect(partnerTaxFieldError('percent', '')).toBe('Enter a value.');
    expect(partnerTaxFieldError('percent', '150')).toContain('0 to 100');
    expect(partnerTaxFieldError('rupees', '1.5')).toContain('whole number of rupees');
    expect(partnerTaxFieldError('percent', '2')).toBeNull();
  });

  it('TEST-PTX-UI-02 only the tenant’s own saved number counts as set, and its version is the one to save against', () => {
    const none = savedPartnerTax(undefined);
    expect(none.complete).toBe(false);
    expect(none.text).toEqual({
      tdsRateBps: '',
      tdsThresholdRupees: '',
      tdsNoPanRateBps: '',
      gstRateBps: '',
    });
    expect(savedPartnerTax(noneSaved()).complete).toBe(false);

    const full = savedPartnerTax(allSaved(3));
    expect(full.complete).toBe(true);
    expect(full.text).toEqual({
      tdsRateBps: '2',
      tdsThresholdRupees: '20000',
      tdsNoPanRateBps: '20',
      gstRateBps: '18',
    });
    expect(full.version.tdsRateBps).toBe(3);

    // A value that comes from a narrower scope does not satisfy the payout check, which reads tenant level only.
    const fromBranch = allSaved().map((s) =>
      s.key === KEYS.gstRateBps ? { ...s, origin: { scopeType: 'BRANCH' } } : s,
    );
    const partial = savedPartnerTax(fromBranch);
    expect(partial.complete).toBe(false);
    expect(partial.text.gstRateBps).toBe('');
    expect(partial.text.tdsRateBps).toBe('2');
    // A value that is not a number (a hand-edited row) is also shown as not set.
    expect(savedPartnerTax(allSaved().map((s) => ({ ...s, value: '2' }))).complete).toBe(false);
  });

  it('TEST-PTX-UI-03 saving sends the values that changed and are valid, each with its own version; nothing when nothing changed', () => {
    const none = savedPartnerTax(noneSaved());
    const typed = { tdsRateBps: '2', tdsThresholdRupees: '20,000', tdsNoPanRateBps: '20', gstRateBps: '18' };
    expect(partnerTaxChanges(none, typed)).toEqual([
      { field: 'tdsRateBps', key: KEYS.tdsRateBps, value: 200, version: 0 },
      { field: 'tdsThresholdRupees', key: KEYS.tdsThresholdRupees, value: 20000, version: 0 },
      { field: 'tdsNoPanRateBps', key: KEYS.tdsNoPanRateBps, value: 2000, version: 0 },
      { field: 'gstRateBps', key: KEYS.gstRateBps, value: 1800, version: 0 },
    ]);
    expect(partnerTaxReady(none, typed)).toBe(true);
    // Nothing typed yet: nothing to save, and not ready because the fields are empty.
    expect(partnerTaxChanges(none, {})).toEqual([]);
    expect(partnerTaxReady(none, {})).toBe(false);
    // One of four typed: that one is a change, but the screen is not ready until the rest hold a valid value.
    expect(partnerTaxReady(none, { tdsRateBps: '2' })).toBe(false);

    const full = savedPartnerTax(allSaved(4));
    expect(partnerTaxChanges(full, {})).toEqual([]);
    expect(partnerTaxChanges(full, { tdsRateBps: '2', gstRateBps: '18.00' })).toEqual([]);
    expect(partnerTaxChanges(full, { tdsRateBps: '1', tdsThresholdRupees: 'x' })).toEqual([
      { field: 'tdsRateBps', key: KEYS.tdsRateBps, value: 100, version: 4 },
    ]);
    expect(partnerTaxReady(full, { tdsThresholdRupees: 'x' })).toBe(false);
  });

  it('TEST-PTX-UI-04 with nothing saved the tab says payouts are blocked, shows empty fields and keeps Save off', () => {
    const html = render(['settings.manage'], noneSaved());
    expect(html).toContain('data-testid="config.partner-tax.status"');
    expect(html).toContain('Not set');
    expect(html).toContain('no payout request can be created');
    expect(html).toContain('TDS rate (%)');
    expect(html).toContain('Yearly TDS threshold');
    expect(html).toContain('TDS rate with no PAN');
    expect(html).toContain('Partner GST rate');
    expect(html).not.toContain('Only an administrator can change these.');
    // Save waits for four valid values.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="config\.partner-tax\.save"/);
  });

  it('TEST-PTX-UI-05 with all four saved the tab shows them as percent and rupees and offers no warning', () => {
    const html = render(['settings.manage'], allSaved());
    expect(html).toContain('Saved');
    expect(html).not.toContain('no payout request can be created');
    expect(html).toMatch(
      /data-testid="config\.partner-tax\.tdsRateBps"[^>]*value="2"|value="2"[^>]*data-testid="config\.partner-tax\.tdsRateBps"/,
    );
    expect(html).toMatch(/value="20000"/);
    expect(html).toMatch(/value="20"/);
    expect(html).toMatch(/value="18"/);
  });

  it('TEST-PTX-UI-06 someone without the settings permission reads the values but cannot change them', () => {
    const html = render(['payout.view'], allSaved());
    expect(html).toContain('Only an administrator can change these.');
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-testid="config\.partner-tax\.tdsRateBps"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="config\.partner-tax\.save"/);
    // The older code that the API still accepts for the same screen counts too.
    const legacy = render(['config.manage'], allSaved());
    expect(legacy).not.toContain('Only an administrator can change these.');
  });
});
