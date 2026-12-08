// DPDP breach register: form rules (migration 0176).
import { describe, expect, it } from 'vitest';
import type { DataBreach } from '@dsa/contracts';
import {
  breachBody,
  breachFormErrors,
  deadlineText,
  emptyBreachForm,
  updateBody,
  updateErrors,
} from './breach-model';

const breach = (over: Partial<DataBreach> = {}): DataBreach => ({
  id: 'dbr_1',
  title: 'Shared drive link exposed',
  description: 'A folder was shared by link by mistake.',
  severity: 'HIGH',
  dataCategories: ['DOCUMENTS'],
  affectedEstimate: 12,
  occurredAt: null,
  detectedAt: '2026-12-08T00:00:00.000Z',
  status: 'DETECTED',
  containmentNote: null,
  boardIntimatedAt: null,
  boardReportAt: null,
  boardReportDueAt: '2026-12-11T00:00:00.000Z',
  boardReportOverdue: false,
  principalsNotifiedAt: null,
  lendersNotifiedAt: null,
  closureNote: null,
  closedAt: null,
  version: 0,
  createdBy: 'usr_1',
  createdAt: '2026-12-08T00:00:00.000Z',
  ...over,
});

describe('DPDP breach register form', () => {
  it('TEST-BRC-UI-01 a new breach needs a title, a description and a kind of data; the estimate is a whole number', () => {
    expect(Object.keys(breachFormErrors(emptyBreachForm())).sort()).toEqual([
      'dataCategories',
      'description',
      'title',
    ]);
    const ok = {
      ...emptyBreachForm(),
      title: 'Link exposed',
      description: 'A folder was shared by mistake.',
      dataCategories: ['DOCUMENTS'],
    };
    expect(breachFormErrors(ok)).toEqual({});
    expect(breachFormErrors({ ...ok, affectedEstimate: '12.5' })).toHaveProperty('affectedEstimate');
    expect(breachBody({ ...ok, affectedEstimate: '12' })).toMatchObject({
      affectedEstimate: 12,
      severity: 'MEDIUM',
    });
  });

  it('TEST-BRC-UI-02 an update sends only what changed, and only notices not yet recorded', () => {
    const b = breach({ boardIntimatedAt: '2026-12-08T01:00:00.000Z' });
    const body = updateBody(b, {
      status: 'CONTAINED',
      containmentNote: 'Link revoked',
      closureNote: '',
      notices: { boardIntimatedAt: '2026-12-08T05:00', principalsNotifiedAt: '2026-12-08T06:00' },
    });
    expect(Object.keys(body).sort()).toEqual(['containmentNote', 'principalsNotifiedAt', 'status']);
    expect(updateErrors(b, { status: 'DETECTED', containmentNote: '', closureNote: '', notices: {} })).toBe(
      'Nothing has changed.',
    );
  });

  it('TEST-BRC-UI-03 the deadline reads as time left, overdue, or report given', () => {
    expect(deadlineText(breach(), new Date('2026-12-10T21:45:00.000Z'))).toBe('2h 15m left');
    expect(deadlineText(breach(), new Date('2026-12-11T08:00:00.000Z'))).toBe('Overdue by 8h 0m');
    expect(deadlineText(breach({ boardReportAt: '2026-12-09T00:00:00.000Z' }))).toBe('Report given');
  });
});
