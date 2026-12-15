// Convert an interested lead that is not qualified yet (owner: Bhushan; project owner's request 2026-12-15). A lead that has already said
// yes (an apply-link submission, or a call recorded "Interested") is not called again. The lead page asks for the applicant type and the
// amount, then takes the lead through the steps the API already has, in order: mark in progress (T-LEAD-02), qualify (T-LEAD-04), convert
// (API-LEAD-007). Each step is its own audited change; a step that was done already is skipped, so a retry after a failure carries on.
import { convertLead, transitionLead } from './api';
import type { ConversionResponse, LeadResource } from './types';

export const APPLICANT_TYPE_OPTIONS = [
  { value: 'SALARIED', label: 'Salaried' },
  { value: 'SELF_EMPLOYED_PROFESSIONAL', label: 'Self-Employed Professional' },
  { value: 'SELF_EMPLOYED_BUSINESS', label: 'Self-Employed Business' },
  { value: 'NON_INDIVIDUAL', label: 'Non-Individual / Entity' },
] as const;

export interface ConvertNowForm {
  applicantType: string;
  amount: string;
  /** Optional: it can be added on the customer later. */
  income: string;
}

/** The amount the customer entered, without trailing zeros ("400000.00" becomes "400000"). */
export function startingAmount(indicative: { amount: string } | null | undefined): string {
  return indicative?.amount ? indicative.amount.replace(/\.0+$/, '') : '';
}

export function convertNowProblems(f: ConvertNowForm): { amount?: string; income?: string } {
  const problems: { amount?: string; income?: string } = {};
  const amount = Number(f.amount.trim());
  if (!f.amount.trim() || Number.isNaN(amount) || amount <= 0) {
    problems.amount = 'Enter a loan amount greater than zero.';
  }
  if (f.income.trim()) {
    const income = Number(f.income.trim());
    if (Number.isNaN(income) || income <= 0)
      problems.income = 'Enter a monthly income greater than zero, or leave it empty.';
  }
  return problems;
}

/** "400000" becomes "400000.00" (money amounts are strings with two decimals). */
export function twoDecimals(value: string): string {
  const v = value.trim();
  return /^\d+$/.test(v) ? `${v}.00` : /^\d+\.\d$/.test(v) ? `${v}0` : v;
}

export interface ConvertNowApi {
  transitionLead: typeof transitionLead;
  convertLead: typeof convertLead;
}

/**
 * Runs the steps still to do for this lead. `onStep` receives the lead after each transition, so the page follows it and a later retry
 * starts from the lead's real state and version.
 */
export async function qualifyAndConvert(
  lead: Pick<LeadResource, 'id' | 'state'>,
  etag: string,
  form: ConvertNowForm,
  onStep: (step: { lead: LeadResource; etag: string }) => void = () => undefined,
  api: ConvertNowApi = { transitionLead, convertLead },
): Promise<ConversionResponse> {
  let state: string = lead.state;
  let version = etag;

  if (state === 'NEW' || state === 'CONTACT_ATTEMPTED') {
    const step = await api.transitionLead(lead.id, { transitionCode: 'T-LEAD-02' }, version);
    state = step.lead.state;
    version = step.etag;
    onStep(step);
  }

  if (state !== 'QUALIFIED') {
    const amount = { amount: twoDecimals(form.amount), currency: 'INR' };
    const income = form.income.trim() ? Number(form.income.trim()) : undefined;
    const step = await api.transitionLead(
      lead.id,
      {
        transitionCode: 'T-LEAD-04',
        qualification: {
          applicantType: form.applicantType,
          requestedAmount: amount,
          tenureMonths: null,
          // TC-WF3-003: kept on the lead and copied to the customer profile at conversion.
          ...(income !== undefined ? { monthlyIncome: income } : {}),
        },
        qualApplicantType: form.applicantType,
        qualRequestedAmount: amount,
      },
      version,
    );
    version = step.etag;
    onStep(step);
  }

  return api.convertLead(lead.id, version);
}
