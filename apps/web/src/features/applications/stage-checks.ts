// What each stage of a loan file needs before the file moves on (owner: Bhushan, 2026-11-28). Pure, so the stage panel and its tests
// agree. Each item is ticked from the file's own data; nothing here decides anything the API decides (the API still refuses a
// transition whose rule is not met). An item the caller cannot see (no permission) reads as "not known", never as done.
import type { CustomerProfileView } from '@dsa/contracts';
import type { StageKey } from './loan-file';

export type CheckState = 'done' | 'todo' | 'optional' | 'unknown';

export interface StageCheck {
  label: string;
  state: CheckState;
  hint?: string;
}

/** Loan types that are lent against a property, so a property must be on the file. */
export const SECURED_CATEGORIES = ['HL', 'LAP'] as const;

const NON_WORKING_EMPLOYMENT = new Set(['RETIRED', 'HOMEMAKER', 'STUDENT']);

/** Required profile fields that are still missing for an applicant or co-applicant. */
export function missingProfileFields(
  profile:
    | (Pick<
        CustomerProfileView,
        | 'constitution'
        | 'employmentType'
        | 'employerName'
        | 'businessName'
        | 'vintageMonths'
        | 'monthlyIncome'
        | 'monthlyObligations'
      > & { hasBankAccount?: boolean })
    | null
    | undefined,
  partyType: 'INDIVIDUAL' | 'ENTITY' = 'INDIVIDUAL',
  opts: { requireBankAccount?: boolean } = {},
): string[] {
  const missing: string[] = [];
  if (partyType === 'ENTITY' && !profile?.constitution) {
    missing.push('Constitution');
  }
  if (!profile?.employmentType) {
    missing.push('Employment type');
  }
  const needsWorkDetails = !profile?.employmentType || !NON_WORKING_EMPLOYMENT.has(profile.employmentType);
  if (needsWorkDetails) {
    if (!profile?.employerName?.trim() && !profile?.businessName?.trim()) {
      missing.push('Employer or business name');
    }
    if (profile?.vintageMonths === null || profile?.vintageMonths === undefined) {
      missing.push('Years in work');
    }
  }
  if (!profile?.monthlyIncome) {
    missing.push('Monthly income');
  }
  if (!profile?.monthlyObligations) {
    missing.push('Monthly EMIs');
  }
  if (opts.requireBankAccount && !profile?.hasBankAccount) {
    missing.push('Bank account details');
  }
  return missing;
}

export interface FileFacts {
  productCategory: string;
  productChosen: boolean;
  tenureMonths: number | null;
  purposeCode: string | null;
  /** The borrower's monthly income on record: true, false, or null when it cannot be read. */
  borrowerIncome: boolean | null;
  /** Whether every required field on the primary applicant's customer profile is filled (null when unreadable). */
  applicantProfileComplete?: boolean | null;
  /** Missing field names for the primary applicant's profile, when known. */
  applicantProfileMissing?: string[];
  /** Whether the primary applicant has saved bank account details (null when unreadable). */
  applicantBankAccountComplete?: boolean | null;
  coApplicants: number;
  /** Whether every co-applicant has all required profile fields filled (true when none, null when unreadable). */
  coApplicantProfilesComplete?: boolean | null;
  /** Summary of missing fields across co-applicants, when known. */
  coApplicantProfileMissing?: string[];
  collateralItems: number | null;
  /** The document checklist: null when it cannot be read. */
  checklist: { total: number; outstandingMandatory: number; complete: boolean } | null;
  /** Lender matching: eligible lenders in the latest run, null when there is no run or it cannot be read. */
  eligibleLenders: number | null;
  /** Lender case statuses, null when they cannot be read. */
  lenderCases: string[] | null;
}

const has = (cases: string[] | null, ...statuses: string[]): CheckState =>
  cases === null ? 'unknown' : cases.some((s) => statuses.includes(s)) ? 'done' : 'todo';

const AFTER_SUBMISSION = [
  'SUBMITTED',
  'UNDER_PROCESSING',
  'QUERY_RAISED',
  'QUERY_RESPONDED',
  'SANCTIONED',
  'PARTIALLY_DISBURSED',
  'DISBURSED',
  'CLOSED',
];

export function stageChecks(stage: StageKey, f: FileFacts): StageCheck[] {
  switch (stage) {
    case 'draft': {
      const secured = (SECURED_CATEGORIES as readonly string[]).includes(f.productCategory);
      const primaryDone =
        f.applicantProfileComplete !== undefined ? f.applicantProfileComplete : f.borrowerIncome;
      const primaryHint =
        f.applicantProfileMissing && f.applicantProfileMissing.length > 0
          ? `Missing on the customer profile: ${f.applicantProfileMissing.join(', ')}.`
          : 'Fill Employment, Employer/Business, Years in work, Monthly income and Monthly EMIs on the customer profile.';
      const checks: StageCheck[] = [
        {
          label: "Primary applicant's profile filled",
          state: primaryDone === null ? 'unknown' : primaryDone ? 'done' : 'todo',
          hint: primaryHint,
        },
        {
          label: 'Loan request complete: amount, tenure and purpose',
          state: f.tenureMonths && f.purposeCode ? 'done' : 'todo',
        },
        {
          label: f.coApplicants > 0 ? `Co-applicants added (${f.coApplicants})` : 'Co-applicants added',
          state: f.coApplicants > 0 ? 'done' : 'optional',
          hint: 'An earning co-applicant raises the eligible amount: their income is clubbed.',
        },
      ];
      if (f.coApplicants > 0) {
        const coDone = f.coApplicantProfilesComplete;
        checks.push({
          label:
            f.coApplicants === 1
              ? "Co-applicant's profile filled"
              : `All co-applicant profiles filled (${f.coApplicants})`,
          state: coDone === null || coDone === undefined ? 'unknown' : coDone ? 'done' : 'todo',
          hint:
            f.coApplicantProfileMissing && f.coApplicantProfileMissing.length > 0
              ? f.coApplicantProfileMissing.join('; ')
              : 'Fill all profile fields for every co-applicant on their customer profile.',
        });
      }
      checks.push(
        {
          label: secured ? 'Property pledged for the loan' : 'Pledged property',
          state:
            f.collateralItems === null
              ? 'unknown'
              : f.collateralItems > 0
                ? 'done'
                : secured
                  ? 'todo'
                  : 'optional',
          hint: secured
            ? 'A secured loan is given against the value of the property.'
            : 'Not needed for an unsecured loan.',
        },
        {
          label: 'Product chosen',
          state: f.productChosen ? 'done' : 'todo',
          hint: 'Chosen when you start the documents.',
        },
      );
      return checks;
    }
    case 'documents': {
      const c = f.checklist;
      return [
        {
          label: 'Document checklist made',
          state: c === null ? 'unknown' : c.total > 0 ? 'done' : 'todo',
        },
        {
          label:
            c && c.total > 0 && !c.complete
              ? `Every mandatory document accepted (${c.outstandingMandatory} still outstanding)`
              : 'Every mandatory document accepted',
          state: c === null ? 'unknown' : c.complete && c.total > 0 ? 'done' : 'todo',
          hint: 'Send the customer an upload link, or upload and review the documents here.',
        },
      ];
    }
    case 'review':
      return [
        {
          label: 'Documents verified',
          state: f.checklist === null ? 'unknown' : f.checklist.complete ? 'done' : 'todo',
        },
        {
          label:
            f.eligibleLenders && f.eligibleLenders > 0
              ? `Lender-wise eligibility worked out (${f.eligibleLenders} eligible)`
              : 'Lender-wise eligibility worked out',
          state: f.eligibleLenders === null ? 'unknown' : f.eligibleLenders > 0 ? 'done' : 'todo',
          hint: 'Run the banking partner match below: at least one banking partner must take the file.',
        },
      ];
    case 'ready':
      return [
        {
          label: 'Banking partner case opened',
          state: has(f.lenderCases, 'DRAFT', 'PACKAGE_READY', ...AFTER_SUBMISSION),
        },
        {
          label: 'Documents bundled and locked',
          state: has(f.lenderCases, 'PACKAGE_READY', ...AFTER_SUBMISSION),
        },
        { label: 'Submitted to the banking partner', state: has(f.lenderCases, ...AFTER_SUBMISSION) },
      ];
    case 'lender':
      return [
        { label: 'Submitted to the banking partner', state: has(f.lenderCases, ...AFTER_SUBMISSION) },
        {
          label: 'Banking partner queries answered',
          state:
            f.lenderCases === null ? 'unknown' : f.lenderCases.includes('QUERY_RAISED') ? 'todo' : 'done',
        },
        {
          label: 'Banking partner decision: approved',
          state: has(f.lenderCases, 'SANCTIONED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED'),
        },
      ];
    case 'sanctioned':
      return [
        {
          label: 'Approval recorded',
          state: has(f.lenderCases, 'SANCTIONED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED'),
        },
        {
          label: 'Loan payout recorded',
          state: has(f.lenderCases, 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED'),
        },
      ];
    case 'disbursed':
      return [
        { label: 'Loan fully paid out', state: has(f.lenderCases, 'DISBURSED', 'CLOSED') },
        {
          label: 'File closed',
          state: has(f.lenderCases, 'CLOSED'),
          hint: 'Close the file once the payout is confirmed.',
        },
      ];
  }
}

/** Items still to do on a stage (optional and unknown ones do not block). */
export const openChecks = (checks: readonly StageCheck[]): number =>
  checks.filter((c) => c.state === 'todo').length;
