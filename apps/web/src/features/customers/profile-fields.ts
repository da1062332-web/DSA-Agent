// Which Profile fields a customer is asked for, by employment type (owner: Bhushan; project owner's request 2026-12-15). A salaried
// customer is asked about the company they work for, not for a business name, GSTIN or Udyam number; a person with a business is asked
// for those. Income and EMIs are asked of everyone. Pure: the form (CustomerProfileTabs.tsx) renders what this says.

export type ProfileFieldKey = 'employerName' | 'businessName' | 'vintageMonths' | 'gstin' | 'udyamNumber';

export interface ProfileFieldPlan {
  /** The employment-specific fields to show, in order. */
  fields: readonly ProfileFieldKey[];
  /** Labels for those fields (and for monthly income), as this employment type words them. */
  labels: Partial<Record<ProfileFieldKey | 'monthlyIncome', string>>;
  /** Shown under the employment-specific fields when there are none to ask. */
  hint: string | null;
}

const INCOME = 'Monthly income (₹)';

const PLANS: Record<string, ProfileFieldPlan> = {
  SALARIED: {
    fields: ['employerName', 'vintageMonths'],
    labels: {
      employerName: 'Company name (employer)',
      vintageMonths: 'Months with this employer',
      monthlyIncome: 'Monthly salary, take-home (₹)',
    },
    hint: null,
  },
  SELF_EMPLOYED_PROFESSIONAL: {
    fields: ['businessName', 'vintageMonths', 'gstin'],
    labels: {
      businessName: 'Practice or firm name',
      vintageMonths: 'Months in practice',
      gstin: 'GSTIN (if registered)',
      monthlyIncome: 'Monthly income from practice (₹)',
    },
    hint: null,
  },
  SELF_EMPLOYED_BUSINESS: {
    fields: ['businessName', 'vintageMonths', 'gstin', 'udyamNumber'],
    labels: {
      businessName: 'Business name',
      vintageMonths: 'Months in this business',
      gstin: 'GSTIN (if registered)',
      udyamNumber: 'Udyam number (if registered)',
      monthlyIncome: 'Monthly business income (₹)',
    },
    hint: null,
  },
  RETIRED: {
    fields: [],
    labels: { monthlyIncome: 'Monthly pension and other income (₹)' },
    hint: null,
  },
  HOMEMAKER: { fields: [], labels: {}, hint: null },
  STUDENT: { fields: [], labels: {}, hint: null },
  OTHER: { fields: [], labels: {}, hint: null },
};

const NOT_CHOSEN: ProfileFieldPlan = {
  fields: [],
  labels: {},
  hint: 'Choose an employment type to see the job or business details we need.',
};

/** The fields to ask for `employmentType` ('' or null when none is chosen yet). */
export function profilePlanFor(employmentType: string | null | undefined): ProfileFieldPlan {
  return (employmentType && PLANS[employmentType]) || NOT_CHOSEN;
}

export const incomeLabelFor = (employmentType: string | null | undefined): string =>
  profilePlanFor(employmentType).labels.monthlyIncome ?? INCOME;
