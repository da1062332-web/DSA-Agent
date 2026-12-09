// F-05 lender status from email: reading an email against the lenders' rules, and the excerpt that is all of the email ever stored. No database.
import { PutLenderEmailRuleSchema, referencePatternProblem } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  automaticStatus,
  extractReference,
  extractStatus,
  maskedExcerpt,
  matchRule,
  parseLenderEmail,
  senderDomainOf,
  senderVerified,
  type EmailRule,
} from './parse';
import { openInboxSecret, sealInboxSecret, verifyEmailSignature } from './store';
import crypto from 'node:crypto';

const lenderX: EmailRule = {
  id: 'ler_X',
  lenderId: 'lnd_X',
  senderDomain: 'lenderx.example.com',
  subjectContains: null,
  referencePattern: '\\b(LX-\\d{3,8})\\b',
  statusWords: {
    sanctioned: 'SANCTIONED',
    'query raised': 'QUERY_RAISED',
    'logged in': 'UNDER_PROCESSING',
    declined: 'REJECTED',
  },
  automatic: true,
};
const lenderY: EmailRule = {
  ...lenderX,
  id: 'ler_Y',
  lenderId: 'lnd_Y',
  senderDomain: 'banky.example.in',
  subjectContains: 'Loan status',
};

describe('F-05 reading a lender email', () => {
  it('TEST-LEM-001 the sender domain comes from the address only, in lower case', () => {
    expect(senderDomainOf('Loans Desk <loans@Mail.LenderX.Example.com>')).toBe('mail.lenderx.example.com');
    expect(senderDomainOf('ops@banky.example.in')).toBe('banky.example.in');
    expect(senderDomainOf('no address')).toBe('');
  });

  it('TEST-LEM-002 a rule matches its domain and its sub-domains, and the subject phrase when it has one', () => {
    expect(matchRule([lenderX, lenderY], 'mail.lenderx.example.com', 'anything').rule?.id).toBe('ler_X');
    expect(matchRule([lenderX, lenderY], 'notlenderx.example.com', 'anything').problem).toBe('NO_RULE');
    expect(matchRule([lenderY], 'banky.example.in', 'Newsletter').problem).toBe('NO_RULE');
    expect(matchRule([lenderY], 'banky.example.in', 'LOAN STATUS update').rule?.id).toBe('ler_Y');
  });

  it('TEST-LEM-003 two lenders on one domain: the one whose subject phrase matched wins; two without a phrase are ambiguous', () => {
    const shared = { ...lenderX, id: 'ler_Z', lenderId: 'lnd_Z', subjectContains: null };
    const phrased = { ...lenderX, id: 'ler_P', lenderId: 'lnd_P', subjectContains: 'Gold loan' };
    expect(matchRule([shared, phrased], 'lenderx.example.com', 'Gold loan LX-1').rule?.id).toBe('ler_P');
    expect(matchRule([shared, lenderX], 'lenderx.example.com', 'LX-1').problem).toBe('AMBIGUOUS_RULE');
  });

  it('TEST-LEM-004 the reference is the first group of the pattern, subject first; two different ones are ambiguous', () => {
    expect(extractReference(lenderX.referencePattern, 'Application LX-991 sanctioned', '')).toEqual({
      reference: 'LX-991',
      problem: null,
    });
    expect(
      extractReference(lenderX.referencePattern, 'Status update', 'Your case lx-12345 is logged in'),
    ).toEqual({
      reference: 'LX-12345',
      problem: null,
    });
    // The subject names the case; a different reference quoted further down the thread does not make it ambiguous.
    expect(
      extractReference(lenderX.referencePattern, 'LX-100 sanctioned', '> earlier: LX-200').reference,
    ).toBe('LX-100');
    expect(extractReference(lenderX.referencePattern, 'LX-100 and LX-200', '').problem).toBe(
      'AMBIGUOUS_REFERENCE',
    );
    expect(extractReference(lenderX.referencePattern, 'Hello', 'no number here').problem).toBe(
      'NO_REFERENCE',
    );
  });

  it('TEST-LEM-005 a status word counts as a whole word in any letter case; words for two statuses are ambiguous', () => {
    expect(extractStatus(lenderX.statusWords, 'Application LX-991 SANCTIONED', '').status).toBe('SANCTIONED');
    expect(extractStatus(lenderX.statusWords, 'LX-991', 'A query raised on your file').status).toBe(
      'QUERY_RAISED',
    );
    expect(extractStatus(lenderX.statusWords, 'LX-991 unsanctioned', '').problem).toBe('NO_STATUS');
    expect(extractStatus(lenderX.statusWords, 'LX-991 sanctioned or declined', '').problem).toBe(
      'AMBIGUOUS_STATUS',
    );
    // The subject decides when it names one status, even if the body mentions another.
    expect(extractStatus(lenderX.statusWords, 'LX-991 sanctioned', 'was logged in last week').status).toBe(
      'SANCTIONED',
    );
  });

  it('TEST-LEM-006 the workflow example: "Application LX-991 sanctioned" from lender X reads as LX-991, SANCTIONED', () => {
    const parsed = parseLenderEmail([lenderX, lenderY], {
      from: 'Credit Ops <credit@lenderx.example.com>',
      subject: 'Application LX-991 sanctioned',
      text: 'Dear partner, the application has been sanctioned.',
    });
    expect(parsed).toMatchObject({
      senderDomain: 'lenderx.example.com',
      reference: 'LX-991',
      status: 'SANCTIONED',
      problem: null,
    });
    expect(parsed.rule?.lenderId).toBe('lnd_X');
  });

  it('TEST-LEM-007 an email with no reference is not applied: it waits for a person', () => {
    const parsed = parseLenderEmail([lenderX], {
      from: 'credit@lenderx.example.com',
      subject: 'Your file is sanctioned',
      text: 'Please call us.',
    });
    expect(parsed.problem).toBe('NO_REFERENCE');
    expect(parsed.reference).toBeNull();
  });

  it('TEST-LEM-008 the excerpt never holds an unmasked PAN, Aadhaar, account or mobile number, or an e-mail address', () => {
    const excerpt = maskedExcerpt(
      'LX-991 sanctioned for ABCDE1234F',
      'Applicant pan abcde1234f, Aadhaar 2345 6789 0123, mobile 9876543210 or +91 98765 43210, account 123456789012, write to ravi.k@example.com. DOB: 01/02/1990',
    );
    for (const raw of [
      'ABCDE1234F',
      'abcde1234f',
      '2345 6789 0123',
      '9876543210',
      '98765 43210',
      '123456789012',
      'ravi.k@example.com',
      '01/02/1990',
    ]) {
      expect(excerpt).not.toContain(raw);
    }
    expect(excerpt.length).toBeLessThanOrEqual(400);
  });

  it('TEST-LEM-009 the excerpt keeps the harmless words, and is at most 300 characters before masking', () => {
    const excerpt = maskedExcerpt('Application LX-991 sanctioned', 'x'.repeat(1000));
    expect(excerpt).toContain('Application LX-991 sanctioned');
    expect(excerpt.length).toBeLessThanOrEqual(300);
  });

  // The review of 2026-12-09 found these got through. Synthetic values only.
  it('TEST-LEM-014 a mobile written 3-3-4 is masked to its last four digits; other digit groups stay', () => {
    const excerpt = maskedExcerpt(
      'LX-991 logged in',
      'Call 987 654 3210 or 987-654-3210. Loan of 5 00 000 for 36 months.',
    );
    expect(excerpt).not.toContain('987 654 3210');
    expect(excerpt).not.toContain('987-654-3210');
    expect(excerpt).toContain('******3210');
    expect(excerpt).toContain('LX-991 logged in');
    expect(excerpt).toContain('36 months');
  });

  it('TEST-LEM-015 a PAN written with spaces is never stored: the excerpt is withheld', () => {
    for (const pan of ['ABCDE 1234 F', 'abcde-1234-f', 'ABCDE.1234.F', 'ABCDE 1234F']) {
      const excerpt = maskedExcerpt('LX-991 query raised', `Please share PAN ${pan} again.`);
      expect(excerpt, pan).not.toContain(pan);
      expect(excerpt, pan).toMatch(/^\[withheld/);
    }
  });

  it('TEST-LEM-016 a date of birth in words, with no key, is masked: every full date goes', () => {
    const excerpt = maskedExcerpt(
      'LX-991 query raised',
      'Applicant born on 12 March 1985 (also written March 12, 1985, 12-Mar-85 and 12/03/1985) needs to re-sign.',
    );
    for (const raw of ['12 March 1985', 'March 12, 1985', '12-Mar-85', '12/03/1985', '1985']) {
      expect(excerpt).not.toContain(raw);
    }
    expect(excerpt).toContain('[date]');
    expect(excerpt).toContain('needs to re-sign');
  });

  it("TEST-LEM-017 the customer's name after a greeting, an honorific or a name label is masked; the status words after it stay", () => {
    const excerpt = maskedExcerpt(
      'LX-991 sanctioned',
      'Dear Mr Ravi Kumar Synthetic, your loan is sanctioned. Applicant name: Priya Testcase. Copy to Mrs. Anita Sample. Hi Sunil, thanks.',
    );
    for (const raw of ['Ravi', 'Kumar', 'Priya', 'Testcase', 'Anita', 'Sample', 'Sunil']) {
      expect(excerpt).not.toContain(raw);
    }
    expect(excerpt).toContain('Dear [name], your loan is sanctioned');
    expect(excerpt).toContain('Applicant name: [name]');
  });
});

describe('F-05 trust before an automatic move (review of 2026-12-09)', () => {
  const pass = (domain: string) => ({ dkim: [{ domain, result: 'pass' as const }] });

  it("TEST-LEM-018 only a DKIM pass for the sender's domain, within the rule's domain, verifies the sender", () => {
    const rule = 'lenderx.example.com';
    expect(senderVerified('lenderx.example.com', rule, pass('lenderx.example.com'))).toBe(true);
    // Relaxed alignment: a sub-domain sender signed by the lender's domain.
    expect(senderVerified('mail.lenderx.example.com', rule, pass('lenderx.example.com'))).toBe(true);
    expect(senderVerified('mail.lenderx.example.com', rule, pass('mail.lenderx.example.com'))).toBe(true);
    // Not verified: nothing checked, a failure, another domain, a parent outside the rule, SPF or DMARC alone.
    expect(senderVerified('lenderx.example.com', rule, undefined)).toBe(false);
    expect(senderVerified('lenderx.example.com', rule, { dkim: [{ domain: rule, result: 'fail' }] })).toBe(
      false,
    );
    expect(senderVerified('lenderx.example.com', rule, pass('attacker.example.net'))).toBe(false);
    expect(senderVerified('lenderx.example.com', rule, pass('example.com'))).toBe(false);
    expect(senderVerified('lenderx.example.com', rule, { spf: 'pass', dmarc: 'pass', dkim: [] })).toBe(false);
    // A pass for the lender's domain does not vouch for a look-alike sender.
    expect(senderVerified('lenderx.example.com.evil.test', rule, pass('lenderx.example.com'))).toBe(false);
  });

  it('TEST-LEM-019 only a login and a query are ever set automatically', () => {
    expect(automaticStatus('UNDER_PROCESSING')).toBe(true);
    expect(automaticStatus('QUERY_RAISED')).toBe(true);
    expect(automaticStatus('SANCTIONED')).toBe(false);
    expect(automaticStatus('REJECTED')).toBe(false);
    expect(automaticStatus(null)).toBe(false);
  });
});

describe('F-05 rules that are safe to run', () => {
  it('TEST-LEM-010 a reference pattern is short, valid, and cannot backtrack for minutes', () => {
    expect(referencePatternProblem('\\b(LX-\\d{3,8})\\b')).toBeNull();
    expect(referencePatternProblem('(a+)+$')).toMatch(/repeat a group/);
    expect(referencePatternProblem('(\\d+)*')).toMatch(/repeat a group/);
    expect(referencePatternProblem('(a)\\1')).toMatch(/back-references/);
    expect(referencePatternProblem('(?=x)y')).toMatch(/look-arounds/);
    expect(referencePatternProblem('[a')).toMatch(/not a valid/);
    expect(referencePatternProblem('x*')).toMatch(/empty/);
    expect(referencePatternProblem('x'.repeat(101))).toMatch(/100/);
  });

  it('TEST-LEM-011 a rule maps words only to the statuses an email may set, and its words hold no identity numbers', () => {
    const base = {
      senderDomain: 'Lender.Example.com',
      referencePattern: 'LX-\\d+',
      statusWords: { sanctioned: 'SANCTIONED' },
      automatic: true,
      active: true,
    };
    expect(PutLenderEmailRuleSchema.parse(base).senderDomain).toBe('lender.example.com');
    expect(
      PutLenderEmailRuleSchema.safeParse({ ...base, statusWords: { submitted: 'SUBMITTED' } }).success,
    ).toBe(false);
    expect(
      PutLenderEmailRuleSchema.safeParse({ ...base, statusWords: { ABCDE1234F: 'SANCTIONED' } }).success,
    ).toBe(false);
    expect(PutLenderEmailRuleSchema.safeParse({ ...base, statusWords: {} }).success).toBe(false);
    expect(
      PutLenderEmailRuleSchema.safeParse({ ...base, senderDomain: 'https://lender.example.com/x' }).success,
    ).toBe(false);
    expect(PutLenderEmailRuleSchema.safeParse({ ...base, referencePattern: '(a+)+' }).success).toBe(false);
  });
});

describe('F-05 the inbox secret and signature', () => {
  const deployment = 'd'.repeat(40);

  it('TEST-LEM-012 the secret is stored sealed and opens only with the deployment secret', () => {
    const sealed = sealInboxSecret('lem_secret_value', deployment);
    expect(sealed).not.toContain('lem_secret_value');
    expect(openInboxSecret(sealed, deployment)).toBe('lem_secret_value');
    expect(() => openInboxSecret(sealed, 'e'.repeat(40))).toThrow();
  });

  it('TEST-LEM-013 the signature covers the timestamp and the exact bytes', () => {
    const raw = Buffer.from('{"messageId":"m1"}');
    const sig = `v1=${crypto.createHmac('sha256', 'k').update('1700000000.').update(raw).digest('hex')}`;
    expect(verifyEmailSignature('k', '1700000000', raw, sig)).toBe(true);
    expect(verifyEmailSignature('k', '1700000001', raw, sig)).toBe(false);
    expect(verifyEmailSignature('k', '1700000000', Buffer.from('{"messageId":"m2"}'), sig)).toBe(false);
    expect(verifyEmailSignature('other', '1700000000', raw, sig)).toBe(false);
  });
});
