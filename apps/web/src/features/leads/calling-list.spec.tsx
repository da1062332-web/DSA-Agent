// TEST-CALL-W: the calling-list screens (owner upload, telecaller tab) and what they send. Synthetic data only.
import type { CallingEntry, CreatedCallingList } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { visibleGroups } from '../../shell/Sidebar';
import { CallingListPage, SAMPLE_CSV, uploadSummary } from './CallingListPage';
import { CallQueuePage } from './CallQueuePage';
import { outcomeBody, outcomeProblem, type EntryOutcomeForm } from './EntryOutcomeDialog';
import { outcomeNotice, ToCallPanel } from './ToCallPanel';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const entry = (id: string, over: Partial<CallingEntry> = {}): CallingEntry => ({
  id,
  listId: 'cls_1',
  fullName: `Synthetic ${id}`,
  mobileMasked: '+91******0001',
  status: 'PENDING',
  assignedUserId: 'usr_sneha',
  assignedUserName: 'Sneha',
  callbackAt: null,
  note: null,
  attempts: 0,
  leadId: null,
  lockVersion: 0,
  ...over,
});

function render(ui: React.ReactElement, seed: (qc: QueryClient) => void = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(qc);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}
const page = <T,>(data: T[]) => ({ data, meta: { nextCursor: null, limit: 200 } });
const signedInWith = (...codes: string[]) =>
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_sneha',
      primaryBranchId: 'br_pune',
      queueIds: [],
      grants: codes.map((code) => ({ code, scope: 'OWN', branchIds: [] })),
    },
    isPending: false,
  } as never);

const form = (over: Partial<EntryOutcomeForm> = {}): EntryOutcomeForm => ({
  outcome: 'INTERESTED',
  note: '',
  date: '2026-12-08',
  time: '11:00',
  fullName: 'Asha Synthetic',
  branchId: 'br_pune',
  productCategory: 'PL',
  pincode: '',
  preferredLanguage: '',
  consentGiven: true,
  ...over,
});

describe('TEST-CALL-W calling-list screens', () => {
  beforeEach(() => signedInWith('lead.update', 'calling_list.work'));

  it('TEST-CALL-W01 a telecaller sees their numbers masked, with Call and Log call', () => {
    const html = render(<ToCallPanel />, (qc) =>
      qc.setQueryData(['calling-entries', 'OPEN'], page([entry('cle_1')])),
    );
    expect(html).toContain('Synthetic cle_1');
    expect(html).toContain('data-testid="leads.to-call.call.cle_1"');
    expect(html).toContain('data-testid="leads.to-call.log.cle_1"');
    expect(html).not.toMatch(/\d{10}/);
  });

  it('TEST-CALL-W02 the call queue opens on the numbers while there are some, else on the leads, with no tabs without the permission', () => {
    const seeded = (entries: CallingEntry[]) => (qc: QueryClient) => {
      qc.setQueryData(['calling-entries', 'OPEN'], page(entries));
      qc.setQueryData(['leads', 'call-queue'], page([]));
    };
    const withNumbers = render(<CallQueuePage />, seeded([entry('cle_1')]));
    expect(withNumbers).toContain('data-testid="leads.to-call.table"');
    expect(withNumbers).not.toContain('data-testid="leads.call-queue.next"');
    const without = render(<CallQueuePage />, seeded([]));
    expect(without).toContain('data-testid="leads.call-queue.tab-numbers"');
    expect(without).toContain('data-testid="leads.call-queue.next"');
    signedInWith('lead.update');
    expect(render(<CallQueuePage />, seeded([entry('cle_1')]))).not.toContain('Numbers to call');
  });

  it('TEST-CALL-W03 interested needs the lead details and consent; other outcomes send no lead', () => {
    expect(outcomeProblem(form())).toBeNull();
    expect(outcomeProblem(form({ consentGiven: false }))).toBe('Confirm the person agreed to be contacted');
    expect(outcomeProblem(form({ productCategory: '' }))).toBe('Choose the loan type');
    expect(outcomeProblem(form({ note: 'PAN ABCDE1234F' }))).toMatch(/identity or account number/);
    expect(outcomeBody(form())).toEqual({
      outcome: 'INTERESTED',
      lead: { fullName: 'Asha Synthetic', branchId: 'br_pune', productCategory: 'PL', consentGiven: true },
    });
    expect(outcomeBody(form({ outcome: 'DO_NOT_CALL', note: ' Asked not to ' }))).toEqual({
      outcome: 'DO_NOT_CALL',
      note: 'Asked not to',
    });
    expect(outcomeBody(form({ outcome: 'CALLBACK' }))).toEqual({
      outcome: 'CALLBACK',
      callbackAt: '2026-12-08T11:00:00+05:30',
    });
  });

  it('TEST-CALL-W04 the owner sees the upload form and the lists, and is told what was left out', () => {
    const empty = render(<CallingListPage />, (qc) =>
      qc.setQueryData(['calling-lists'], { pages: [page([])], pageParams: [undefined] }),
    );
    expect(empty).toContain('data-testid="leads.calling-list.file"');
    expect(empty).toContain('download="calling-list-sample.csv"');
    expect(SAMPLE_CSV.split('\r\n')[0]).toBe('name,mobile');
    expect(empty).toContain('No calling list yet');
    const list = {
      addedCount: 3,
      skipped: { invalid: 1, duplicateInFile: 0, alreadyListed: 0, doNotCall: 2 },
    } as CreatedCallingList;
    expect(uploadSummary(list)).toBe(
      '3 numbers added. Left out: 1 with a bad name or number, 2 marked do not call.',
    );
    expect(
      outcomeNotice({ ...entry('cle_2', { status: 'INTERESTED' }), leadDuplicateFlag: 'PROBABLE' } as never),
    ).toMatch(/duplicate/);
  });

  it('TEST-CALL-W05 the menu shows Calling list to whoever manages lists only', () => {
    const labels = (...codes: string[]) =>
      visibleGroups(false, (c) => codes.includes(c)).flatMap((g) => g.items.map((i) => i.label));
    expect(labels('calling_list.manage', 'lead.read')).toContain('Calling list');
    expect(labels('calling_list.work', 'lead.read', 'lead.update')).not.toContain('Calling list');
  });
});
