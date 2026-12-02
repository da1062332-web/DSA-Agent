// TEST-RSN-W: P4-01 reason helpers for the lead screens (owner: Bhushan).
import type { ReasonMaster } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { codeFromLabel } from '../configuration/ReasonMastersPanel';
import {
  followUpUtc,
  groupedLabel,
  istDateTime,
  notInterestedReasonText,
  pickableReasons,
  reasonText,
} from './enquiry';

const r = (
  id: string,
  reasonType: ReasonMaster['reasonType'],
  label: string,
  sortOrder: number,
  active = true,
) =>
  ({
    id,
    reasonType,
    code: id.toUpperCase(),
    label,
    sortOrder,
    active,
    lockVersion: 1,
    createdAt: '',
    updatedAt: '',
  }) as ReasonMaster;

const all = [
  r('b', 'NOT_INTERESTED', 'Rate too high', 10),
  r('a', 'DISQUALIFIED', 'Low CIBIL score', 20),
  r('c', 'DISQUALIFIED', 'Duplicate lead', 10),
  r('d', 'NOT_INTERESTED', 'Old reason', 5, false),
  r('e', 'LENDER_REJECT', 'Outside lender policy', 10),
];

describe('TEST-RSN-W P4-01 reason helpers', () => {
  it('TEST-RSN-W01 a dropdown offers active reasons of the given lists, list by list, in sort order', () => {
    expect(pickableReasons(all, ['DISQUALIFIED', 'NOT_INTERESTED']).map((x) => x.id)).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(pickableReasons(all, ['NOT_INTERESTED']).map((x) => x.id)).toEqual(['b']);
  });

  it('TEST-RSN-W02 a lead shows its reason by label, marked when retired since', () => {
    expect(reasonText(all, 'b')).toBe('Rate too high');
    expect(reasonText(all, 'd')).toBe('Old reason (retired)');
    expect(reasonText(all, null)).toBeNull();
    expect(reasonText(all, 'zz')).toBeNull();
    expect(groupedLabel(all[1]!, true)).toBe('Disqualified · Low CIBIL score');
    expect(groupedLabel(all[1]!, false)).toBe('Low CIBIL score');
  });

  it('TEST-RSN-W03 a code is made from the label, and India time is shown', () => {
    expect(codeFromLabel('Rate too high!')).toBe('RATE_TOO_HIGH');
    expect(codeFromLabel('  Fees / charges ')).toBe('FEES_CHARGES');
    expect(istDateTime('2026-12-02T05:00:00Z')).toMatch(/10:30/);
    expect(istDateTime(null)).toBe('');
  });

  it('TEST-RSN-W04 a follow-up is sent as a UTC instant the lead API accepts (not +05:30)', () => {
    const iso = followUpUtc('2026-12-02', '11:00');
    expect(iso).toBe('2026-12-02T05:30:00.000Z');
    // The lead API validates nextFollowUpAt with z.string().datetime(), which refuses an offset.
    expect(z.string().datetime().safeParse(iso).success).toBe(true);
    expect(z.string().datetime().safeParse('2026-12-02T11:00:00+05:30').success).toBe(false);
  });

  it('TEST-RSN-W05 beside Not interested only a Not interested reason shows, not a later disqualification reason', () => {
    expect(notInterestedReasonText(all, 'b')).toBe('Rate too high');
    expect(notInterestedReasonText(all, 'd')).toBe('Old reason (retired)');
    expect(notInterestedReasonText(all, 'a')).toBeNull();
    expect(notInterestedReasonText(all, null)).toBeNull();
  });
});
