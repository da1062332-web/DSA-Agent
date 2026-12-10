// F-04 staff incentives: the pages render for finance, a branch reader, and someone with no incentive permission.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { MyIncentivesPage, StaffIncentivesPage } from './StaffIncentivesPage';
import { routeAllowed } from '../../shell/access';

let held: string[] = [];
vi.mock('../../api/useMe', () => ({
  useMe: () => ({ data: { id: 'usr_1', displayName: 'Synthetic Finance', grants: [] }, isLoading: false }),
  hasPermission: (_me: unknown, code: string) => held.includes(code),
}));
vi.mock('./api', () => ({
  listPlans: vi.fn().mockResolvedValue([]),
  createPlan: vi.fn(),
  updatePlan: vi.fn(),
  listRuns: vi.fn().mockResolvedValue([]),
  getRun: vi.fn(),
  prepareRun: vi.fn(),
  approveRun: vi.fn(),
  cancelRun: vi.fn(),
  adjustLine: vi.fn(),
  downloadPayrollFile: vi.fn(),
  listMine: vi.fn().mockResolvedValue([]),
}));

function render(node: React.ReactElement, codes: string[]) {
  held = codes;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-INC-WEB-02 staff incentives pages', () => {
  it('shows the runs, the prepare button and the plans tab to finance', () => {
    const html = render(<StaffIncentivesPage />, ['incentive.read', 'incentive.manage']);
    expect(html).toContain('data-testid="incentives.tab-runs"');
    expect(html).toContain('data-testid="incentives.tab-plans"');
    expect(html).toContain('data-testid="incentives.prepare"');
  });

  it('shows a branch reader the runs without the prepare button', () => {
    const html = render(<StaffIncentivesPage />, ['incentive.read']);
    expect(html).toContain('data-testid="incentives.runs"');
    expect(html).not.toContain('data-testid="incentives.prepare"');
  });

  it('tells someone without an incentive permission that there is no access, and still shows them their own', () => {
    expect(render(<StaffIncentivesPage />, [])).toContain('do not have access to staff incentives');
    expect(render(<MyIncentivesPage />, [])).toContain('data-testid="incentives.mine"');
  });

  it('opens My incentives only with incentive.own and Staff incentives only with an incentive permission', () => {
    const none = () => false;
    expect(routeAllowed('/my-incentives', none, false)).toBe(false);
    expect(routeAllowed('/my-incentives', (c) => c === 'incentive.own', false)).toBe(true);
    expect(routeAllowed('/staff-incentives', none, false)).toBe(false);
    expect(routeAllowed('/staff-incentives', (c) => c === 'incentive.read', false)).toBe(true);
    expect(routeAllowed('/my-incentives', none, true)).toBe(false);
  });
});
