// TEST-LEAD-P301-W: the call queue's order and filter, and the callback dialog's India-time default (task P3-01).
import { describe, expect, it } from 'vitest';
import { myCallLeads, orderCallQueue } from './CallQueuePage';
import { callbackInPast, defaultCallback, formatIndianMobile, istToday } from './TelecallerActions';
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

  it('TEST-LEAD-P301-W02 only open leads the telecaller owns or that wait in their queues, without the not interested ones', () => {
    const mine = myCallLeads(
      [
        lead('own'),
        lead('queued', { ownerUserId: null, ownerQueueId: 'wq_mr' }),
        lead('other-queue', { ownerUserId: null, ownerQueueId: 'wq_ta' }),
        lead('someone-else', { ownerUserId: 'usr_amit' }),
        lead('converted', { state: 'CONVERTED' }),
        lead('not-interested', { state: 'IN_PROGRESS', enquiryOutcome: 'NOT_INTERESTED' }),
      ],
      { id: 'usr_sneha', queueIds: ['wq_mr'] },
    );
    expect(mine.map((l) => l.id)).toEqual(['own', 'queued']);
  });

  it('TEST-LEAD-P301-W04 the proposed callback is the next whole hour at least 30 minutes ahead, within 10:00-19:00 India time', () => {
    // 12:12 in India (06:42Z) -> 13:00 today; the 10:00 the dialog used to offer had already passed.
    expect(defaultCallback(new Date('2026-12-01T06:42:00Z'))).toEqual({ date: '2026-12-01', time: '13:00' });
    // 12:40 in India -> 14:00 (13:00 is under 30 minutes away).
    expect(defaultCallback(new Date('2026-12-01T07:10:00Z'))).toEqual({ date: '2026-12-01', time: '14:00' });
    // 07:00 in India -> 10:00 the same day.
    expect(defaultCallback(new Date('2026-12-01T01:30:00Z'))).toEqual({ date: '2026-12-01', time: '10:00' });
    // 19:10 in India -> 10:00 the next day.
    expect(defaultCallback(new Date('2026-12-01T13:40:00Z'))).toEqual({ date: '2026-12-02', time: '10:00' });
    // 23:50 on 31 Dec in India -> 10:00 on 1 Jan.
    expect(defaultCallback(new Date('2026-12-31T18:20:00Z'))).toEqual({ date: '2027-01-01', time: '10:00' });
  });

  it('TEST-LEAD-P301-W05 a callback time that has passed is flagged before saving', () => {
    const now = new Date('2026-12-01T06:42:00Z'); // 12:12 in India
    expect(callbackInPast('2026-12-01', '10:00', now)).toBe(true);
    expect(callbackInPast('2026-12-01', '12:12', now)).toBe(true);
    expect(callbackInPast('2026-12-01', '12:13', now)).toBe(false);
    expect(callbackInPast('2026-12-02', '09:00', now)).toBe(false);
    expect(callbackInPast('', '10:00', now)).toBe(false);
  });

  it('TEST-LEAD-P301-W03 "today" for the callback date is the India date', () => {
    expect(istToday(new Date('2026-12-01T20:00:00Z'))).toBe('2026-12-02');
    expect(istToday(new Date('2026-12-01T10:00:00Z'))).toBe('2026-12-01');
  });

  it('TEST-LEAD-P301-W06 a revealed Indian mobile is shown in 5-5 groups; anything else as stored', () => {
    expect(formatIndianMobile('+919876530104')).toBe('+91 98765 30104');
    expect(formatIndianMobile('+14155550100')).toBe('+14155550100');
  });
});
