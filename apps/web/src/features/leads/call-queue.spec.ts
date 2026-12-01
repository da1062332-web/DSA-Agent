// TEST-LEAD-P301-W: the call queue's order and filter, and the callback dialog's India-time default (task P3-01).
import { describe, expect, it } from 'vitest';
import { myCallLeads, orderCallQueue } from './CallQueuePage';
import { istToday } from './TelecallerActions';
import type { LeadResource } from './types';

const lead = (id: string, over: Partial<LeadResource> = {}): LeadResource =>
  ({
    id,
    fullName: `Lead ${id}`,
    state: 'NEW',
    priority: 'MEDIUM',
    contactAttempts: 0,
    nextFollowUpAt: null,
    ownerUserId: 'usr_sneha',
    ownerQueueId: null,
    createdAt: '2026-12-01T04:00:00Z',
    ...over,
  }) as LeadResource;

describe('TEST-LEAD-P301-W call queue', () => {
  const now = new Date('2026-12-01T06:00:00Z');

  it('TEST-LEAD-P301-W01 due callbacks first, then never-called new leads by priority and age, then the rest by follow-up', () => {
    const ordered = orderCallQueue(
      [
        lead('later', { state: 'IN_PROGRESS', contactAttempts: 1, nextFollowUpAt: '2026-12-02T05:00:00Z' }),
        lead('new-old', { createdAt: '2026-11-30T04:00:00Z' }),
        lead('new-high', { priority: 'HIGH' }),
        lead('due', { state: 'IN_PROGRESS', contactAttempts: 1, nextFollowUpAt: '2026-12-01T05:00:00Z' }),
        lead('tried', { state: 'CONTACT_ATTEMPTED', contactAttempts: 2 }),
      ],
      now,
    );
    expect(ordered.map((l) => l.id)).toEqual(['due', 'new-high', 'new-old', 'later', 'tried']);
  });

  it('TEST-LEAD-P301-W02 only open leads the telecaller owns or that wait in their queues', () => {
    const mine = myCallLeads(
      [
        lead('own'),
        lead('queued', { ownerUserId: null, ownerQueueId: 'wq_mr' }),
        lead('other-queue', { ownerUserId: null, ownerQueueId: 'wq_ta' }),
        lead('someone-else', { ownerUserId: 'usr_amit' }),
        lead('converted', { state: 'CONVERTED' }),
      ],
      { id: 'usr_sneha', queueIds: ['wq_mr'] },
    );
    expect(mine.map((l) => l.id)).toEqual(['own', 'queued']);
  });

  it('TEST-LEAD-P301-W03 "today" for the callback date is the India date', () => {
    expect(istToday(new Date('2026-12-01T20:00:00Z'))).toBe('2026-12-02');
    expect(istToday(new Date('2026-12-01T10:00:00Z'))).toBe('2026-12-01');
  });
});
