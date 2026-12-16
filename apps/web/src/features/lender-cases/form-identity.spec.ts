// TEST-FRM-WEB: the identity details laid over the bank application form. Synthetic values only.
import type { FormIdentityResponseView } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import type { ApplicationSummarySnapshot } from '../applications/file/DownloadApplicationButton';
import {
  applyFormIdentity,
  dateOfBirthText,
  DEFAULT_IDENTITY_REASON,
  identityMessage,
  identityReasonProblem,
} from './form-identity';

const party = (partyId: string | undefined, name: string): ApplicationSummarySnapshot['parties'][number] => ({
  ...(partyId ? { partyId } : {}),
  name,
  role: 'Primary applicant',
  partyType: 'Individual',
  relationship: '',
  employment: 'Salaried',
  workplace: 'Example Co',
  vintage: '3 y 0 m',
  monthlyIncome: 'Rs. 85,000.00',
  monthlyObligations: 'Rs. 12,000.00',
  constitution: '',
  pan: 'ZZZPZ****Z',
  birthYear: '1988',
  mobile: '98******10',
  email: 'as***@example.com',
  gstin: '',
  udyam: '',
  addresses: [],
  bank: null,
  consents: [],
});

const snapshot = (parties: ApplicationSummarySnapshot['parties']): ApplicationSummarySnapshot =>
  ({ parties }) as unknown as ApplicationSummarySnapshot;

const read = (people: Partial<FormIdentityResponseView['people'][number]>[]): FormIdentityResponseView => ({
  lenderCaseId: 'lcs_1',
  revealedAt: '2026-12-16T10:00:00.000Z',
  people: people.map((p, i) => ({
    partyId: `pty_${i + 1}`,
    customerId: `cus_${i + 1}`,
    role: 'PRIMARY',
    withheld: null,
    pan: 'ZZZPZ9999Z',
    dateOfBirth: '1988-03-14',
    mobile: '9876543210',
    email: 'asha.synthetic@example.com',
    ...p,
  })),
});

describe('TEST-FRM-WEB form identity', () => {
  it('TEST-FRM-WEB-01 a date of birth is written from its own text, never shifted by the time zone', () => {
    expect(dateOfBirthText('1988-03-14')).toBe('14 Mar 1988');
    expect(dateOfBirthText('2000-01-01')).toBe('1 Jan 2000');
    expect(dateOfBirthText('1999-12-31')).toBe('31 Dec 1999');
    expect(dateOfBirthText(null)).toBe('');
    expect(dateOfBirthText('14/03/1988')).toBe('');
    expect(dateOfBirthText('1988-13-14')).toBe('');
  });

  it('TEST-FRM-WEB-02 the clear values replace the masked ones for the person they belong to, matched by party, and the input is not changed', () => {
    const input = snapshot([party('pty_1', 'Asha Verma'), party('pty_2', 'Rakesh Verma')]);
    const { snapshot: out, outcome } = applyFormIdentity(
      input,
      read([{}, { dateOfBirth: '1985-07-02', pan: 'AAAPA1111A', mobile: null, email: null }]),
    );
    expect(outcome).toEqual({ state: 'FULL' });
    expect(out.parties[0]).toMatchObject({
      identityShown: true,
      pan: 'ZZZPZ9999Z',
      dateOfBirth: '14 Mar 1988',
      birthYear: '1988',
      mobile: '9876543210',
      email: 'asha.synthetic@example.com',
    });
    expect(out.parties[1]).toMatchObject({
      pan: 'AAAPA1111A',
      dateOfBirth: '2 Jul 1985',
      birthYear: '1985',
      mobile: 'Not recorded',
      email: 'Not recorded',
    });
    // The snapshot given is untouched.
    expect(input.parties[0]).toMatchObject({ pan: 'ZZZPZ****Z', mobile: '98******10' });
    expect(input.parties[0]!.identityShown).toBeUndefined();
  });

  it('TEST-FRM-WEB-03 a person who was withheld keeps the masked values and gets a note saying why; the outcome counts them', () => {
    const { snapshot: out, outcome } = applyFormIdentity(
      snapshot([
        party('pty_1', 'Asha Verma'),
        party('pty_2', 'Rakesh Verma'),
        party('pty_3', 'Verma Traders'),
      ]),
      read([
        {},
        { withheld: 'NO_CONSENT', pan: null, dateOfBirth: null, mobile: null, email: null },
        { withheld: 'NOT_PERMITTED', pan: null, dateOfBirth: null, mobile: null, email: null },
      ]),
    );
    expect(outcome).toEqual({ state: 'PARTIAL', withheld: 2 });
    expect(out.parties[1]).toMatchObject({
      pan: 'ZZZPZ****Z',
      identityNote: expect.stringContaining('not agreed to share'),
    });
    expect(out.parties[2]).toMatchObject({
      mobile: '98******10',
      identityNote: expect.stringContaining('may not reveal'),
    });
    expect(out.parties[1]!.identityShown).toBeUndefined();
  });

  it('TEST-FRM-WEB-04 a person the reply does not name stays masked, and nobody shown at all is reported as masked', () => {
    const { snapshot: out, outcome } = applyFormIdentity(
      snapshot([party(undefined, 'No party id'), party('pty_9', 'Not in the reply')]),
      read([{}]),
    );
    expect(outcome.state).toBe('MASKED');
    expect(out.parties.every((p) => p.identityShown === undefined && p.pan === 'ZZZPZ****Z')).toBe(true);
  });

  it('TEST-FRM-WEB-05 the reason is 5 to 200 characters once trimmed', () => {
    expect(DEFAULT_IDENTITY_REASON).toBe('Submission to the banking partner');
    expect(identityReasonProblem(DEFAULT_IDENTITY_REASON)).toBeNull();
    expect(identityReasonProblem('   abc  ')).toContain('at least 5');
    expect(identityReasonProblem('x'.repeat(201))).toContain('200');
    expect(identityReasonProblem('x'.repeat(200))).toBeNull();
  });

  it('TEST-FRM-WEB-06 each outcome says what the form carries, so the user knows before sending it', () => {
    expect(identityMessage({ state: 'SKIPPED' })).toBe('');
    expect(identityMessage({ state: 'FULL' })).toContain('filled in on the form');
    expect(identityMessage({ state: 'PARTIAL', withheld: 1 })).toContain('except for 1 person left masked');
    expect(identityMessage({ state: 'PARTIAL', withheld: 2 })).toContain('except for 2 people left masked');
    expect(identityMessage({ state: 'MASKED', why: 'the project has no second factor' })).toContain(
      'could not be filled in (the project has no second factor)',
    );
  });
});
