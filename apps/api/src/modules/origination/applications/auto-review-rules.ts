// Automatic credit review: the checks (owner: Bhushan, 2026-11-28; migration 0155). Pure, no I/O, so the job, the API and the tests
// agree. The file is marked ready for submission (T-APP-04) by the system only when every check passes; one failed check leaves it at
// Credit review for a person holding application.review. The checks are the things a credit reviewer looks at before a file may go to
// a lender, written down so the system can apply them the same way every time.

export const AUTO_REVIEW_FLAG = 'application.auto_credit_review' as const;
export const AUTO_REVIEW_JOB = 'APPLICATION_AUTO_REVIEW' as const;
/** Loan types lent against a property: the property must be on the file. */
export const SECURED_CATEGORIES = ['HL', 'LAP'] as const;

export type AutoReviewCheckCode =
  | 'AT_CREDIT_REVIEW'
  | 'NOT_ON_HOLD'
  | 'DOCUMENTS_COMPLETE'
  | 'BORROWER_INCOME'
  | 'BORROWER_BANK_ACCOUNT'
  | 'PROPERTY_PLEDGED'
  | 'ELIGIBLE_LENDER';

export interface AutoReviewCheck {
  code: AutoReviewCheckCode;
  label: string;
  result: 'PASS' | 'FAIL';
  /** Why it failed, or what was found; never a personal figure (no income, no name). */
  detail: string | null;
}

export interface AutoReviewFacts {
  status: string;
  onHold: boolean;
  productCategory: string;
  requestedAmount: string;
  tenureMonths: number | null;
  /** Mandatory checklist items and their statuses. */
  mandatoryItems: { status: string }[];
  /** The borrower's monthly income is on record (on the application or the customer profile). */
  borrowerIncome: boolean;
  /** The borrower's bank account details are on record. */
  hasBankAccount?: boolean;
  liveCollateral: number;
  /** The latest lender match run, or null when none has been run. */
  latestMatch: { eligibleCount: number; requestedAmount: string | null; tenureMonths: number | null } | null;
}

const DONE = ['ACCEPTED', 'WAIVED', 'NOT_APPLICABLE'];

/** Two-place amounts compared as numbers ("500000.00" and "500000" are the same request). */
const sameAmount = (a: string | null, b: string | null) =>
  a !== null && b !== null && Number(a) === Number(b);

/** The checks, in the order they are run and shown. The property check is there only for a secured loan. */
export function plannedChecks(productCategory: string): { code: AutoReviewCheckCode; label: string }[] {
  const secured = (SECURED_CATEGORIES as readonly string[]).includes(productCategory);
  return [
    { code: 'AT_CREDIT_REVIEW', label: 'The file is at Credit review' },
    { code: 'NOT_ON_HOLD', label: 'The file is not on hold' },
    { code: 'DOCUMENTS_COMPLETE', label: 'Every mandatory document is accepted' },
    { code: 'BORROWER_INCOME', label: "The borrower's monthly income is on record" },
    { code: 'BORROWER_BANK_ACCOUNT', label: "The borrower's bank account details are on record" },
    ...(secured ? [{ code: 'PROPERTY_PLEDGED' as const, label: 'The property pledged is on the file' }] : []),
    { code: 'ELIGIBLE_LENDER', label: 'At least one lender is eligible for the current request' },
  ];
}

/** One check against the facts. */
export function runCheck(code: AutoReviewCheckCode, f: AutoReviewFacts): AutoReviewCheck {
  const label = plannedChecks(f.productCategory).find((c) => c.code === code)?.label ?? code;
  const pass = (detail: string | null = null): AutoReviewCheck => ({ code, label, result: 'PASS', detail });
  const fail = (detail: string): AutoReviewCheck => ({ code, label, result: 'FAIL', detail });
  switch (code) {
    case 'AT_CREDIT_REVIEW':
      return f.status === 'UNDER_REVIEW'
        ? pass()
        : fail(`The file is ${f.status.toLowerCase().replace(/_/g, ' ')}.`);
    case 'NOT_ON_HOLD':
      return f.onHold ? fail('Clear the hold first.') : pass();
    case 'DOCUMENTS_COMPLETE': {
      if (f.mandatoryItems.length === 0) return fail('The document checklist has no mandatory items yet.');
      const open = f.mandatoryItems.filter((i) => !DONE.includes(i.status)).length;
      return open === 0
        ? pass(`${f.mandatoryItems.length} mandatory document(s) accepted, waived or not applicable.`)
        : fail(`${open} mandatory document(s) still to be accepted.`);
    }
    case 'BORROWER_INCOME':
      return f.borrowerIncome ? pass() : fail("Record the borrower's monthly income on their profile.");
    case 'BORROWER_BANK_ACCOUNT':
      return f.hasBankAccount !== false
        ? pass()
        : fail("Record the borrower's bank account details on their customer profile.");
    case 'PROPERTY_PLEDGED':
      return f.liveCollateral > 0
        ? pass(`${f.liveCollateral} property(ies) on the file.`)
        : fail('Add the property pledged: this loan is lent against it.');
    case 'ELIGIBLE_LENDER': {
      const m = f.latestMatch;
      if (!m) return fail('Run the lender match on the Credit review step.');
      if (!sameAmount(m.requestedAmount, f.requestedAmount) || m.tenureMonths !== f.tenureMonths) {
        return fail('The amount or tenure changed after the last lender match: run it again.');
      }
      return m.eligibleCount > 0
        ? pass(`${m.eligibleCount} lender(s) eligible.`)
        : fail('No lender is eligible.');
    }
  }
}

/** Every planned check against the facts. */
export function runAllChecks(f: AutoReviewFacts): AutoReviewCheck[] {
  return plannedChecks(f.productCategory).map((c) => runCheck(c.code, f));
}

export const allPass = (checks: readonly AutoReviewCheck[]): boolean =>
  checks.length > 0 && checks.every((c) => c.result === 'PASS');
