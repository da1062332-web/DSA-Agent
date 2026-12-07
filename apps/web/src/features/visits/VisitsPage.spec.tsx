// F-06 field visits: the page renders for an RM, a manager, and someone with neither.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { VisitsPage } from './VisitsPage';

let held: string[] = [];
vi.mock('../../api/useMe', () => ({
  useMe: () => ({ data: { id: 'usr_1', displayName: 'Synthetic RM', grants: [] }, isLoading: false }),
  hasPermission: (_me: unknown, code: string) => held.includes(code),
}));
vi.mock('./api', () => ({
  listVisitPlans: vi.fn().mockResolvedValue([]),
  getVisitSummary: vi.fn().mockResolvedValue([]),
  createVisitPlan: vi.fn(),
  updateVisitPlan: vi.fn(),
  markVisited: vi.fn(),
  markMissed: vi.fn(),
}));

function render(codes: string[]) {
  held = codes;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/visits']}>
        <VisitsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-VIS-WEB-06 field visits page', () => {
  it('shows My day with the plan button to someone who can plan', () => {
    const html = render(['activity.create']);
    expect(html).toContain('data-testid="visits.mine"');
    expect(html).toContain('data-testid="visits.plan-open"');
    expect(html).not.toContain('data-testid="visits.team"');
  });

  it('shows only the team view to a manager who cannot plan', () => {
    const html = render(['attendance.manage']);
    expect(html).toContain('data-testid="visits.team"');
    expect(html).not.toContain('data-testid="visits.plan-open"');
  });

  it('shows both tabs to someone who can plan and manage', () => {
    const html = render(['activity.create', 'attendance.manage']);
    expect(html).toContain('data-testid="visits.tab-mine"');
    expect(html).toContain('data-testid="visits.tab-team"');
  });

  it('tells someone with neither permission that there is no access', () => {
    const html = render([]);
    expect(html).toContain('do not have access to field visits');
  });
});
