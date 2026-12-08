// DPDP breach register contracts (migration 0176).
import { describe, expect, it } from 'vitest';
import {
  boardReportDeadline,
  breachClosureGaps,
  RecordDataBreachSchema,
  UpdateDataBreachSchema,
} from './data-breach';
import { ID_PREFIXES } from './ids';

describe('data breach register contracts', () => {
  it('TEST-BRC-CTR-001 the Board report is due 72 hours after detection, and is overdue only while it is missing', () => {
    const detected = new Date('2026-12-08T10:00:00Z');
    expect(boardReportDeadline(detected, null, new Date('2026-12-11T09:59:00Z'))).toEqual({
      dueAt: new Date('2026-12-11T10:00:00Z'),
      overdue: false,
    });
    expect(boardReportDeadline(detected, null, new Date('2026-12-11T10:01:00Z')).overdue).toBe(true);
    expect(
      boardReportDeadline(detected, new Date('2026-12-12T00:00:00Z'), new Date('2026-12-13T00:00:00Z'))
        .overdue,
    ).toBe(false);
  });

  it('TEST-BRC-CTR-002 closing needs both Board notices and the people told, unless none were affected', () => {
    const none = {
      boardIntimatedAt: null,
      boardReportAt: null,
      principalsNotifiedAt: null,
      affectedEstimate: 12,
    };
    expect(breachClosureGaps(none)).toEqual(['BOARD_INTIMATION', 'BOARD_REPORT', 'PRINCIPALS_NOTICE']);
    expect(
      breachClosureGaps({ ...none, boardIntimatedAt: 'x', boardReportAt: 'y', affectedEstimate: 0 }),
    ).toEqual([]);
    expect(
      breachClosureGaps({ ...none, boardIntimatedAt: 'x', boardReportAt: 'y', principalsNotifiedAt: 'z' }),
    ).toEqual([]);
  });

  it('TEST-BRC-CTR-003 a record needs a title, a description, a severity and at least one data category; no identity numbers', () => {
    const ok = {
      title: 'Shared drive link exposed',
      description: 'A folder of synthetic salary slips was shared by link by mistake.',
      severity: 'HIGH',
      dataCategories: ['DOCUMENTS'],
    };
    expect(RecordDataBreachSchema.safeParse(ok).success).toBe(true);
    expect(RecordDataBreachSchema.safeParse({ ...ok, dataCategories: [] }).success).toBe(false);
    expect(
      RecordDataBreachSchema.safeParse({ ...ok, description: 'Leaked PAN ABCDE1234F of a customer' }).success,
    ).toBe(false);
    expect(
      RecordDataBreachSchema.safeParse({
        ...ok,
        occurredAt: '2026-12-08T10:00:00Z',
        detectedAt: '2026-12-07T10:00:00Z',
      }).success,
    ).toBe(false);
    expect(UpdateDataBreachSchema.safeParse({ status: 'REOPENED' }).success).toBe(false);
    expect(ID_PREFIXES).toContain('dbr');
  });
});
