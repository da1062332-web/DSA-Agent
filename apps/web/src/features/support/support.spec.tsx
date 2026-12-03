// P4-12 support desk web (owner: Dipanshu): the SLA badge, the report and root-cause checks (no identity numbers), the moves offered per
// status, the record links, and the screens: the button only with support_ticket.create, the queue's actions only for a manager.
import type { SupportTicket } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as MeModule from '../../api/useMe';
import { ReportProblemButton } from './ReportProblemButton';
import {
  EMPTY_REPORT,
  nextMoves,
  recordPath,
  reportBody,
  reportProblems,
  rootCauseProblem,
  slaBadge,
} from './support';
import { TicketTable } from './TicketTable';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof MeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});
vi.mock('../../shell/display', () => ({
  UserName: ({ id }: { id: string | null }) => <span>{id ?? 'Unassigned'}</span>,
}));

const NOW = new Date('2026-12-02T10:00:00Z');
const ticket = (over: Partial<SupportTicket> = {}): SupportTicket => ({
  id: 'stk_1',
  referenceType: 'LOAN_APPLICATION',
  referenceId: 'app_1',
  stageAtReport: 'SUBMITTED',
  issueType: 'LENDER_INTEGRATION',
  priority: 'P1',
  status: 'OPEN',
  title: 'Lender case will not submit',
  description: 'The button spins.',
  reporterId: 'usr_rep',
  assigneeId: null,
  rootCause: null,
  dueAt: '2026-12-02T14:00:00Z',
  breachedAt: null,
  resolvedAt: null,
  resolvedBy: null,
  closedAt: null,
  version: 0,
  createdAt: '2026-12-02T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z',
  ...over,
});
const meWith = (codes: string[]) =>
  vi.mocked(MeModule.useMe).mockReturnValue({
    data: { id: 'usr_me', grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })) },
  } as never);
const render = (node: React.ReactNode) =>
  renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );

describe('P4-12 support desk web', () => {
  beforeEach(() => vi.clearAllMocks());

  it('TEST-SUP-WEB-001 the SLA badge: time left, amber in the last hour, red once breached, and how a finished ticket ended', () => {
    expect(slaBadge(ticket(), NOW)).toEqual({ label: 'Due in 4 h', color: 'info' });
    expect(slaBadge(ticket({ dueAt: '2026-12-02T10:30:00Z' }), NOW)).toEqual({
      label: 'Due in 30 min',
      color: 'warning',
    });
    expect(slaBadge(ticket({ dueAt: '2026-12-02T09:00:00Z' }), NOW).color).toBe('error');
    expect(
      slaBadge(ticket({ breachedAt: '2026-12-02T09:00:00Z', dueAt: '2026-12-03T00:00:00Z' }), NOW).label,
    ).toBe('SLA breached');
    expect(slaBadge(ticket({ status: 'RESOLVED' }), NOW)).toEqual({ label: 'Done in SLA', color: 'success' });
    expect(slaBadge(ticket({ status: 'CLOSED', breachedAt: '2026-12-02T09:00:00Z' }), NOW).label).toBe(
      'Done · SLA missed',
    );
    expect(slaBadge(ticket({ dueAt: '2026-12-05T10:00:00Z' }), NOW).label).toBe('Due in 3 days');
  });

  it('TEST-SUP-WEB-002 the report form needs a kind of problem, a title and a description, and refuses identity numbers', () => {
    const target = { referenceType: 'LOAN_APPLICATION' as const, referenceId: 'app_1', stage: 'SUBMITTED' };
    expect(Object.keys(reportProblems(EMPTY_REPORT, target)).sort()).toEqual([
      'description',
      'issueType',
      'title',
    ]);
    const ok = {
      issueType: 'BUG' as const,
      priority: 'P2' as const,
      title: 'Page breaks',
      description: 'It shows a blank page.',
    };
    expect(reportProblems(ok, target)).toEqual({});
    expect(reportProblems({ ...ok, description: 'Customer ABCDE1234F missing' }, target).description).toMatch(
      /PAN/,
    );
    expect(reportBody(ok, target)).toEqual({
      referenceType: 'LOAN_APPLICATION',
      referenceId: 'app_1',
      stageAtReport: 'SUBMITTED',
      issueType: 'BUG',
      priority: 'P2',
      title: 'Page breaks',
      description: 'It shows a blank page.',
    });
    // A stage that is not a status code is left out; GENERAL never sends a record.
    expect(reportBody(ok, { ...target, stage: 'Sent to bank' }).stageAtReport).toBeNull();
    expect(reportBody(ok, { referenceType: 'GENERAL', referenceId: 'app_1' }).referenceId).toBeNull();
  });

  it('TEST-SUP-WEB-003 resolving needs a real root cause; the moves follow the status; records link to their page', () => {
    expect(rootCauseProblem('n/a')).toMatch(/at least 5/);
    expect(rootCauseProblem('Account 004512345678 blocked')).toMatch(/PAN/);
    expect(rootCauseProblem('Missing empanelment for the lender')).toBeNull();
    expect(nextMoves('OPEN').map((m) => m.to)).toEqual(['IN_PROGRESS', 'RESOLVED']);
    expect(nextMoves('RESOLVED').map((m) => m.to)).toEqual(['CLOSED', 'IN_PROGRESS']);
    expect(nextMoves('CLOSED')).toEqual([]);
    expect(recordPath('LENDER_CASE', 'lc_1')).toBe('/lender-cases/lc_1');
    expect(recordPath('GENERAL', null)).toBeNull();
  });

  it('TEST-SUP-WEB-004 the Report a problem button shows only with support_ticket.create', () => {
    meWith(['lead.read']);
    expect(render(<ReportProblemButton referenceType="LEAD" referenceId="lead_1" />)).not.toContain(
      'support.report.open',
    );
    meWith(['support_ticket.create']);
    expect(render(<ReportProblemButton referenceType="LEAD" referenceId="lead_1" />)).toContain(
      'data-testid="support.report.open"',
    );
  });

  it('TEST-SUP-WEB-005 the queue offers a manager the moves and Assign to me; a reporter sees the same ticket read-only, with its root cause', () => {
    const managed = render(<TicketTable tickets={[ticket()]} manage meId="usr_me" />);
    for (const id of [
      'support.row.stk_1.IN_PROGRESS',
      'support.row.stk_1.RESOLVED',
      'support.row.stk_1.assignMe',
    ]) {
      expect(managed).toContain(`data-testid="${id}"`);
    }
    const resolved = ticket({
      status: 'RESOLVED',
      rootCause: 'Missing empanelment',
      resolvedAt: NOW.toISOString(),
    });
    const mine = render(<TicketTable tickets={[resolved]} manage={false} />);
    expect(mine).not.toContain('support.row.stk_1.CLOSED');
    expect(mine).not.toContain('assignMe');
    expect(mine).toContain('data-testid="support.row.stk_1.rootCause"');
    expect(render(<TicketTable tickets={[]} manage={false} />)).toContain('support.list.empty');
  });
});
