// P2-05 DSA dashboard cards (owner: Dipanshu). Rendered with the three reports already in the query cache, so the figures, the
// empty states and the permission gate can be checked; the display helpers are pure.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommissionGapDto, LenderFunnelDto, TurnaroundDto } from '@dsa/contracts';
import * as useMeModule from '../../../api/useMe';
import { DsaDashboardCards } from './DsaDashboardCards';
import { delta, monthLabel, pctText, thisMonth } from './dsa-format';

vi.mock('../../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const period = thisMonth();
const scope = { level: 'ORGANISATION' as const, branchId: null, userId: null };
const inr = (amount: string) => ({ amount, currency: 'INR' });
const funnel: LenderFunnelDto = {
  report: 'LENDER_FUNNEL',
  period,
  previousPeriod: period,
  scope,
  asOf: '2026-11-30T05:00:00.000Z',
  totals: {
    current: { leads: 120, logins: 48, sanctioned: 22, disbursed: 18 },
    previous: { leads: 100, logins: 50, sanctioned: 22, disbursed: 15 },
  },
  lenders: [
    {
      lenderId: 'lnd_h',
      lenderName: 'Synthetic Bank',
      current: { logins: 48, sanctioned: 22, disbursed: 18 },
      previous: { logins: 50, sanctioned: 22, disbursed: 15 },
      loginToSanctionPct: 45.83,
      sanctionToDisbursalPct: 81.82,
    },
  ],
};
const commission: CommissionGapDto = {
  report: 'COMMISSION_GAP',
  period,
  scope,
  asOf: funnel.asOf,
  totals: {
    earned: inr('240000.00'),
    received: inr('190000.00'),
    shortfall: inr('50000.00'),
    excess: inr('0.00'),
  },
  unmatchedReceived: inr('10000.00'),
  lenders: [],
  months: [{ period, earned: inr('240000.00'), received: inr('190000.00') }],
};
const tat: TurnaroundDto = {
  report: 'TURNAROUND',
  period,
  scope,
  asOf: funnel.asOf,
  calendar: { source: 'DEFAULT', name: 'Bank week (default)', timezone: 'Asia/Kolkata' },
  stages: [
    { stage: 'LEAD_TO_LOGIN', count: 0, averageWorkingDays: null, lenders: [] },
    {
      stage: 'LOGIN_TO_SANCTION',
      count: 22,
      averageWorkingDays: 4.2,
      lenders: [{ lenderId: 'lnd_h', lenderName: 'Synthetic Bank', count: 22, averageWorkingDays: 4.2 }],
    },
    { stage: 'SANCTION_TO_DISBURSAL', count: 0, averageWorkingDays: null, lenders: [] },
  ],
};

function setMe(codes: string[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: { id: 'usr_1', grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })) },
    isPending: false,
  } as unknown as ReturnType<typeof useMeModule.useMe>);
}

function render(drillRows: unknown[] = []) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['dsa-dashboard', 'funnel', { period }], funnel);
  qc.setQueryData(['dsa-dashboard', 'commission', { period }], commission);
  qc.setQueryData(['dsa-dashboard', 'tat', { period }], tat);
  qc.setQueryData(['dsa-dashboard', 'drilldown', { period }], {
    pages: [{ data: drillRows, meta: { nextCursor: null, limit: 25 } }],
    pageParams: [undefined],
  });
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DsaDashboardCards />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P2-05 DSA dashboard cards', () => {
  beforeEach(() => setMe(['report.read']));

  it('TEST-DSA-WEB-001 the funnel shows each stage with its change, and the lender row with its conversion', () => {
    const html = render();
    expect(html).toContain('data-testid="dsaDash.funnel.leads"');
    expect(html).toContain('120');
    expect(html).toContain('+20 vs');
    expect(html).toContain('−2 vs'); // logins 48 against 50
    expect(html).toContain('data-testid="dsaDash.funnel.lender.lnd_h"');
    expect(html).toContain('45.8%');
  });

  it('TEST-DSA-WEB-002 commission shows earned, received and short in rupees, the unmatched note and the empty lender list', () => {
    const html = render();
    expect(html).toContain('₹2,40,000');
    expect(html).toContain('₹1,90,000');
    expect(html).toContain('data-testid="dsaDash.commission.short"');
    expect(html).toContain('₹50,000');
    expect(html).toContain('not yet matched to a file');
    expect(html).toContain('data-testid="dsaDash.commission.empty"');
  });

  it('TEST-DSA-WEB-003 turnaround shows working days per stage, a dash where nothing ended, and names the calendar', () => {
    const html = render();
    expect(html).toContain('4.2 working days');
    expect(html).toContain('data-testid="dsaDash.tat.LEAD_TO_LOGIN"');
    expect(html).toContain('—');
    expect(html).toContain('default bank calendar');
  });

  it('TEST-DSA-WEB-006 the drill-down shows the UNASSIGNED row as plain text that cannot be opened', () => {
    const zero = { amount: '0.00', currency: 'INR' };
    const row = (level: string, id: string, name: string, leads: number) => ({
      level,
      id,
      name,
      leads,
      logins: 0,
      sanctioned: 0,
      disbursed: 0,
      earned: zero,
      received: zero,
      loginToSanctionAverageWorkingDays: null,
    });
    const html = render([
      row('USER', 'usr_a', 'Synthetic RM', 2),
      row('UNASSIGNED', 'UNASSIGNED', 'Unassigned or another branch', 2),
    ]);
    expect(html).toContain('data-testid="dsaDash.drill.usr_a"');
    expect(html).toContain('data-testid="dsaDash.drill.unassigned"');
    expect(html).toContain('Unassigned or another branch');
    expect(html).not.toContain('data-testid="dsaDash.drill.UNASSIGNED"');
    expect(html).toContain('>RM<');
  });

  it('TEST-DSA-WEB-004 nothing renders without a report permission', () => {
    setMe(['lead.read', 'performance.read']);
    expect(render()).not.toContain('data-testid="dsaDash"');
  });

  it('TEST-DSA-WEB-005 helpers: change against last month, percentages and month names', () => {
    expect(delta(5, 3)).toBe('+2');
    expect(delta(3, 5)).toBe('−2');
    expect(delta(4, 4)).toBe('±0');
    expect(pctText(null)).toBe('—');
    expect(pctText(45.833)).toBe('45.8%');
    expect(monthLabel('2026-11')).toMatch(/Nov.*2026/);
    expect(thisMonth(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12');
  });
});
