// apps/api/src/modules/integrations/lender-email/parse.ts — task F-05 (Prathamesh's lane, built by Dipanshu). Reading a lender's email: which
// lender's rule it falls under, the lender's reference, and the status its words mean. Pure: no database, no clock. The rules decide only what
// is suggested; whether it is applied is decided by the caller (a confident match on an automatic rule), and the case service decides whether
// the move is legal.
import {
  LENDER_EMAIL_AUTOMATIC_STATUSES,
  containsPanSpaced,
  freeTextNoS3,
  type InboundEmailAuthentication,
  type LenderEmailOutcome,
  type LenderEmailStatus,
} from '@dsa/contracts';
import { redactSecrets } from '../../../http/redact';
import { sanitizeProviderPayload } from '../adapter';

export interface EmailRule {
  id: string;
  lenderId: string;
  senderDomain: string;
  subjectContains: string | null;
  referencePattern: string;
  statusWords: Record<string, LenderEmailStatus>;
  automatic: boolean;
}

export interface ParsedEmail {
  senderDomain: string;
  rule: EmailRule | null;
  reference: string | null;
  status: LenderEmailStatus | null;
  /** Why nothing more could be read, or null when rule, reference and status were all found (the case is looked up afterwards). */
  problem: Extract<
    LenderEmailOutcome,
    'NO_RULE' | 'AMBIGUOUS_RULE' | 'NO_REFERENCE' | 'AMBIGUOUS_REFERENCE' | 'NO_STATUS' | 'AMBIGUOUS_STATUS'
  > | null;
}

/** How much of the body the rules read: a lender's status line is near the top, and a bounded input keeps a pattern's run time bounded. */
export const BODY_READ_LIMIT = 4000;
const EXCERPT_LIMIT = 300;

/** The domain of an address such as `Loans Desk <loans@mail.lender.example>`; lower case, or '' when there is none. */
export function senderDomainOf(from: string): string {
  const m = /@([A-Za-z0-9.-]+)>?\s*$/.exec(from.trim());
  return m ? m[1]!.toLowerCase().replace(/\.$/, '') : '';
}

const domainMatches = (domain: string, ruleDomain: string) =>
  domain === ruleDomain || domain.endsWith(`.${ruleDomain}`);

/**
 * Whether the sender is proven: a DKIM signature that passed, whose signing domain is the sender's domain or a parent of it (relaxed
 * alignment, as DMARC reads it) and lies within the lender's rule domain. SPF and DMARC alone do not count: SPF checks the envelope sender,
 * not the From line a person sees, and a DMARC pass can rest on SPF. No authentication block means nothing was checked: not verified.
 */
export function senderVerified(
  senderDomain: string,
  ruleDomain: string,
  auth: InboundEmailAuthentication | undefined,
): boolean {
  if (!senderDomain || !auth) return false;
  return auth.dkim.some(
    (sig) =>
      sig.result === 'pass' &&
      sig.domain.includes('.') &&
      domainMatches(senderDomain, sig.domain) &&
      domainMatches(sig.domain, ruleDomain),
  );
}

/** Whether an email may set this status without a person (UNDER_PROCESSING, QUERY_RAISED); SANCTIONED and REJECTED always wait for review. */
export const automaticStatus = (status: LenderEmailStatus | null): boolean =>
  status !== null && (LENDER_EMAIL_AUTOMATIC_STATUSES as readonly string[]).includes(status);

/** The rule the email falls under: sender domain (or a sub-domain of it), then the subject phrase when the rule has one. */
export function matchRule(
  rules: readonly EmailRule[],
  domain: string,
  subject: string,
): { rule: EmailRule | null; problem: 'NO_RULE' | 'AMBIGUOUS_RULE' | null } {
  const bySender = rules.filter((r) => domainMatches(domain, r.senderDomain));
  const bySubject = bySender.filter(
    (r) => !r.subjectContains || subject.toLowerCase().includes(r.subjectContains.toLowerCase()),
  );
  if (bySubject.length === 0) return { rule: null, problem: 'NO_RULE' };
  if (bySubject.length === 1) return { rule: bySubject[0]!, problem: null };
  // Two lenders on one domain: the rule with a subject phrase that matched is more specific than one without.
  const specific = bySubject.filter((r) => r.subjectContains);
  if (specific.length === 1) return { rule: specific[0]!, problem: null };
  return { rule: null, problem: 'AMBIGUOUS_RULE' };
}

/** The lender's reference: the first capturing group of the pattern, else the whole match. Subject first, then the body. */
export function extractReference(
  pattern: string,
  subject: string,
  body: string,
): { reference: string | null; problem: 'NO_REFERENCE' | 'AMBIGUOUS_REFERENCE' | null } {
  let re: RegExp;
  try {
    re = new RegExp(pattern, 'gi');
  } catch {
    return { reference: null, problem: 'NO_REFERENCE' };
  }
  const found = new Set<string>();
  for (const text of [subject, body.slice(0, BODY_READ_LIMIT)]) {
    for (const m of text.matchAll(re)) {
      const value = (m[1] ?? m[0]).trim();
      if (value) found.add(value.toUpperCase());
      if (found.size > 1) return { reference: null, problem: 'AMBIGUOUS_REFERENCE' };
    }
    // A reference in the subject is the one the email is about; one quoted further down a thread is not.
    if (found.size === 1) break;
  }
  const [reference] = [...found];
  if (!reference) return { reference: null, problem: 'NO_REFERENCE' };
  if (reference.length > 60 || freeTextNoS3(reference)) return { reference: null, problem: 'NO_REFERENCE' };
  return { reference, problem: null };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The status the email's words mean. A word counts as a whole word (any letter case). The subject decides when it names exactly one status;
 * otherwise the body must name exactly one. Words for two different statuses make the email ambiguous: a person reads it.
 */
export function extractStatus(
  statusWords: Record<string, LenderEmailStatus>,
  subject: string,
  body: string,
): { status: LenderEmailStatus | null; problem: 'NO_STATUS' | 'AMBIGUOUS_STATUS' | null } {
  const statusesIn = (text: string) => {
    const found = new Set<LenderEmailStatus>();
    for (const [word, status] of Object.entries(statusWords)) {
      if (new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(word.trim())}($|[^A-Za-z0-9])`, 'i').test(text))
        found.add(status);
    }
    return found;
  };
  for (const text of [subject, body.slice(0, BODY_READ_LIMIT)]) {
    const found = statusesIn(text);
    if (found.size === 1) return { status: [...found][0]!, problem: null };
    if (found.size > 1) return { status: null, problem: 'AMBIGUOUS_STATUS' };
  }
  return { status: null, problem: 'NO_STATUS' };
}

/**
 * A mobile number written in groups (98765 43210, 987 654 3210, +91 98765-43210), which the plain 9-18 digit rule does not see. The run is
 * masked only when it holds exactly ten digits (twelve with the 91 code), keeping the last four; other digit groups are left as they are.
 */
const GROUPED_DIGITS = /(?<![\d])(?:\+?91[\s-]?)?[6-9]\d{1,4}(?:[\s-]\d{2,5}){1,3}(?![\d])/g;
const maskMobile = (s: string) => {
  const digits = s.replace(/\D/g, '');
  const mobile = digits.length === 10 || (digits.length === 12 && digits.startsWith('91'));
  return mobile ? `******${digits.slice(-4)}` : s;
};

/** A full date (12 March 1985, March 12, 1985, 12-Mar-85, 12/03/1985): a date of birth needs no key to be one, so every full date goes. */
const FULL_DATE =
  /\b\d{1,2}(?:st|nd|rd|th)?[\s/.-]+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s/.,-]+\d{2,4}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{2,4}\b|\b\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}\b/gi;

/**
 * A person's name where a status email puts it: after a greeting (Dear Mr Rao, Hi Priya), after an honorific anywhere (Mrs. Iyer), or after
 * a name label (Applicant name: ..., Customer: ...). The name is the capitalised words that follow (up to four), so the lower-case text
 * after it stays. Names elsewhere in free prose cannot be told from other words, which is one reason the excerpt is short.
 */
const NAME_PLACES: readonly RegExp[] = [
  /\b([Dd]ear|DEAR|[Hh]i|[Hh]ello|[Aa]ttn\.?|[Aa]ttention)([\s:,]+)(?:(?:Mr|Mrs|Ms|Miss|Mx|Dr|Shri|Sri|Smt|Kumari|MR|MRS|MS|DR)\.?\s+)?[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,3}/g,
  /\b(Mr|Mrs|Ms|Miss|Mx|Dr|Shri|Sri|Smt|Kumari|MR|MRS|MS|DR)(\.?\s+)[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,3}/g,
  /\b((?:[Aa]pplicant|[Cc]ustomer|[Bb]orrower|[Cc]lient|APPLICANT|CUSTOMER|BORROWER)(?:'s)?(?:\s+[Nn]ame)?|[Nn]ame|NAME)(\s*[:-]\s*)[A-Za-z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,3}/g,
];
const maskNames = (text: string) =>
  NAME_PLACES.reduce(
    (t, re) => t.replace(re, (_m, lead: string, sep: string) => `${lead}${sep}[name]`),
    text,
  );

const WITHHELD = '[withheld: the text looks like it holds an identity or account number]';

/**
 * At most 300 characters of the subject and the start of the body, with every e-mail address, PAN, Aadhaar, account or mobile number, full
 * date and name after a greeting, honorific or name label masked. If anything identity-shaped still shows after masking (also a PAN written
 * with spaces), the whole excerpt is withheld rather than stored.
 */
export function maskedExcerpt(subject: string, body: string): string {
  const raw = `${subject.trim()} | ${body.replace(/\s+/g, ' ').trim()}`.slice(0, EXCERPT_LIMIT);
  const masked = maskNames(
    redactSecrets(String(sanitizeProviderPayload(raw)))
      .replace(GROUPED_DIGITS, maskMobile)
      .replace(FULL_DATE, '[date]'),
  );
  return freeTextNoS3(masked) || containsPanSpaced(masked) ? WITHHELD : masked.slice(0, 400);
}

/** Everything the rules can read from one email. The case is looked up by the caller (it needs the database). */
export function parseLenderEmail(
  rules: readonly EmailRule[],
  email: { from: string; subject: string; text: string },
): ParsedEmail {
  const senderDomain = senderDomainOf(email.from);
  const matched = matchRule(rules, senderDomain, email.subject);
  if (!matched.rule)
    return { senderDomain, rule: null, reference: null, status: null, problem: matched.problem };
  const ref = extractReference(matched.rule.referencePattern, email.subject, email.text);
  const st = extractStatus(matched.rule.statusWords, email.subject, email.text);
  return {
    senderDomain,
    rule: matched.rule,
    reference: ref.reference,
    status: st.status,
    problem: ref.problem ?? st.problem,
  };
}
