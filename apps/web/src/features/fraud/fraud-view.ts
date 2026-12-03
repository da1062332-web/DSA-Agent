// The fraud and risk check on screen (P4-16): pure rules, no React. What a check is called, what it says in words, who may do what, and whether what a
// person typed is acceptable before it is sent. The API checks all of it again.
import {
  CreateNegativeListEntrySchema,
  OverrideFraudCheckSchema,
  type FraudBand,
  type FraudCheckResource,
  type NegativeListEntryResource,
  type NegativeListKind,
} from '@dsa/contracts';

export type Tone = 'success' | 'warning' | 'error' | 'default' | 'info';
type Can = (code: string) => boolean;

export const BAND_LABEL: Record<FraudBand, string> = {
  LOW: 'Low risk',
  MEDIUM: 'Medium risk',
  HIGH: 'High risk',
};
const BAND_TONE: Record<FraudBand, Tone> = { LOW: 'success', MEDIUM: 'warning', HIGH: 'error' };

export interface RiskBadge {
  label: string;
  tone: Tone;
  /** A sentence under the badge: what it means and what can be done. */
  explanation: string;
}

/** The badge of a check and the sentence that explains it. A check whose vendor did not answer is never drawn as a clean pass. */
export function riskBadge(check: FraudCheckResource): RiskBadge {
  const base = BAND_LABEL[check.band];
  if (check.override) {
    return {
      label: `${base}, overridden`,
      tone: 'warning',
      explanation: `Overridden with a reason: ${check.override.reason}`,
    };
  }
  if (check.status === 'VENDOR_ERROR') {
    return {
      label: `${base}, not complete`,
      tone: check.band === 'HIGH' ? 'error' : 'warning',
      explanation:
        check.band === 'HIGH'
          ? 'The fraud vendor did not answer, and the checks that did run found a high risk. Run the check again when the vendor is back.'
          : 'The fraud vendor did not answer, so this check is not complete and is not a pass. Run the check again.',
    };
  }
  if (check.band === 'HIGH') {
    return {
      label: check.holdApplied ? `${base}, on hold` : base,
      tone: 'error',
      explanation: check.holdApplied
        ? 'This application was put on hold. Someone who may override can lift the hold by giving a reason.'
        : check.suppressedByCheckId
          ? 'The same findings were overridden earlier, so the application was not held again.'
          : 'The application was already on hold, so that hold was left as it is.',
    };
  }
  return {
    label: base,
    tone: BAND_TONE[check.band],
    explanation:
      check.band === 'LOW'
        ? 'Nothing was found against this application.'
        : 'Something needs a look, but nothing was held.',
  };
}

/** What was said by the fraud vendor, in one line. */
export function vendorLine(vendor: FraudCheckResource['vendor']): string {
  switch (vendor.status) {
    case 'NOT_CONFIGURED':
      return 'Checked by the internal rules only: no fraud vendor is connected.';
    case 'NO_CONSENT':
      return 'The fraud vendor was not asked: the customer has not given consent for it.';
    case 'OK':
      return `Fraud vendor${vendor.provider ? ` (${vendor.provider})` : ''}: ${BAND_LABEL[vendor.band ?? 'LOW'].toLowerCase()}.`;
    case 'ERROR':
      return 'The fraud vendor did not answer.';
  }
}

export const canReadFraud = (can: Can): boolean => can('fraud.read');
export const canRunCheck = (can: Can): boolean => can('fraud.read');
export const canManageNegativeList = (can: Can): boolean => can('fraud.override');
/** Only a HIGH check that nobody has overridden, to someone who holds fraud.override. */
export const canOverride = (check: FraudCheckResource | null, can: Can): boolean =>
  !!check && check.band === 'HIGH' && !check.override && can('fraud.override');

/** Why this reason cannot be sent, or null. The same rule as the API (5 to 500 characters of plain words). */
export function reasonProblem(reason: string, min = 5): string | null {
  const text = reason.trim();
  if (text.length < min) return `Give a reason of at least ${min} characters.`;
  if (text.length > 500) return 'A reason is at most 500 characters.';
  const parsed = OverrideFraudCheckSchema.safeParse({ reason: text.length < 5 ? 'valid' : text });
  return parsed.success ? null : 'Write the reason in plain words: no PAN, account number or date of birth.';
}

export const KIND_LABELS: Record<NegativeListKind, string> = {
  MOBILE: 'Mobile number',
  EMAIL: 'E-mail address',
  PAN: 'PAN',
  EMPLOYER: 'Employer',
};
export const KIND_HINTS: Record<NegativeListKind, string> = {
  MOBILE: 'For example 98765 43210. Only a masked form is kept.',
  EMAIL: 'Only a masked form is kept.',
  PAN: 'Five letters, four digits and a letter. Only ABCDE****F is kept.',
  EMPLOYER: 'The name of the company, shown as typed.',
};
export const KINDS: readonly NegativeListKind[] = ['MOBILE', 'EMAIL', 'PAN', 'EMPLOYER'];

export interface EntryDraft {
  kind: NegativeListKind;
  value: string;
  reason: string;
}
export const emptyDraft = (): EntryDraft => ({ kind: 'MOBILE', value: '', reason: '' });

/** What is wrong with a draft entry, by field. The rules are the API's own schema. */
export function entryProblems(draft: EntryDraft): { value?: string; reason?: string } {
  const parsed = CreateNegativeListEntrySchema.safeParse({
    kind: draft.kind,
    value: draft.value,
    reason: draft.reason,
  });
  if (parsed.success) return {};
  const out: { value?: string; reason?: string } = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (field === 'value' && !out.value) out.value = valueMessage(draft);
    if (field === 'reason' && !out.reason) out.reason = reasonProblem(draft.reason, 3) ?? 'Give a reason.';
  }
  return out;
}

function valueMessage(draft: EntryDraft): string {
  if (draft.value.trim() === '') return 'Enter a value.';
  switch (draft.kind) {
    case 'PAN':
      return 'A PAN is five letters, four digits and a letter.';
    case 'MOBILE':
      return 'A mobile number is digits, with an optional + and spaces.';
    case 'EMAIL':
      return 'This is not an e-mail address.';
    case 'EMPLOYER':
      return 'An employer name is at least three characters and holds no identity or account number.';
  }
}

export const entryLine = (entry: Pick<NegativeListEntryResource, 'kind' | 'displayHint'>): string =>
  `${KIND_LABELS[entry.kind]}: ${entry.displayHint}`;
