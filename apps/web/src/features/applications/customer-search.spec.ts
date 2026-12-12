// TEST-WEB-SRCH customer search box rules (2026-11-28). Synthetic values only.
import { describe, expect, it } from 'vitest';
import { isMobileTerm, searchHint, searchProblem, searchTerm } from './customer-search';

describe('TEST-WEB-SRCH customer search box', () => {
  it('TEST-WEB-SRCH-01 isMobileTerm recognizes Indian mobile numbers for QuickCustomerDialog', () => {
    for (const m of ['9876500011', '+91 98765 00011', '09876500011', '919876500011', '98765-00011']) {
      expect(isMobileTerm(m), m).toBe(true);
    }
  });

  it('TEST-WEB-SRCH-02 search rejects mobile numbers and PAN/Aadhaar/account numbers', () => {
    for (const num of ['98765', '9876500011', '123412341234', 'ABCDE1234F']) {
      expect(searchTerm(num), num).toBeNull();
      expect(searchProblem(num), num).toMatch(/customer name/i);
    }
  });

  it('TEST-WEB-SRCH-03 a name needs 2 letters', () => {
    expect(searchTerm('a')).toBeNull();
    expect(searchProblem('a')).toMatch(/2 letters/);
    expect(searchTerm('as')).toBe('as');
    expect(searchHint('')).toMatch(/2 letters of the customer name/);
  });
});
