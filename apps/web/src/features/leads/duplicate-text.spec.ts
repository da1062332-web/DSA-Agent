// Manual test report 2026-12-02, LEAD-04 / DEF-17: the duplicate toast read "a exact duplicate", and the lead page listed the same lead
// twice as "Possible match 1" and "Possible match 2".
import { describe, expect, it } from 'vitest';
import { duplicatePhrase, duplicateCandidates } from './duplicate-text';

describe('duplicate wording (DEF-17)', () => {
  it('TEST-UI-LEAD-DUP-01 the article follows the word', () => {
    expect(duplicatePhrase('EXACT')).toBe('an exact duplicate');
    expect(duplicatePhrase('POSSIBLE')).toBe('a possible duplicate');
    expect(duplicatePhrase('LIKELY_MATCH')).toBe('a likely match duplicate');
  });

  it('TEST-UI-LEAD-DUP-02 each other lead is listed once, and never the lead itself', () => {
    expect(duplicateCandidates('lead_a', ['lead_b', 'lead_b', 'lead_a', 'lead_c'])).toEqual([
      'lead_b',
      'lead_c',
    ]);
    expect(duplicateCandidates('lead_a', null)).toEqual([]);
    expect(duplicateCandidates('lead_a', undefined)).toEqual([]);
  });
});
