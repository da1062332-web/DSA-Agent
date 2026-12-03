// P4-03 (Bhushan): the duplicate review screen says why a pair was flagged; the lead form takes an optional year of birth.
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MatchReasons } from './DuplicateReviewsPage';
import { validateLead, type LeadForm } from './validation';

const form: LeadForm = {
  fullName: 'Synthetic Person',
  mobile: '9876500403',
  email: '',
  pincode: '411001',
  amount: '',
  branchId: 'br_web',
  subSource: '',
  campaign: '',
  noticeVersion: 'v1.0',
};

describe('P4-03 duplicate reasons and year of birth', () => {
  it('TEST-DDP-WEB-03 every match reason reads as words; an old review without reasons reads as a mobile match', () => {
    const html = renderToString(
      <MatchReasons reasons={['MOBILE', 'EMAIL', 'NAME_BIRTH_YEAR_PINCODE', 'PAN']} />,
    );
    for (const label of ['Same mobile', 'Same e-mail', 'Same name, birth year and pincode', 'Same PAN'])
      expect(html).toContain(label);
    expect(renderToString(<MatchReasons reasons={[]} />)).toContain('Same mobile');
  });

  it('TEST-DDP-WEB-04 the year of birth is optional, four digits, not in the future', () => {
    expect(validateLead(form).birthYear).toBeUndefined();
    expect(validateLead({ ...form, birthYear: '1988' }).birthYear).toBeUndefined();
    expect(validateLead({ ...form, birthYear: '88' }).birthYear).toBeDefined();
    expect(validateLead({ ...form, birthYear: '1850' }).birthYear).toBeDefined();
    expect(
      validateLead({ ...form, birthYear: String(new Date().getFullYear() + 1) }).birthYear,
    ).toBeDefined();
  });
});
