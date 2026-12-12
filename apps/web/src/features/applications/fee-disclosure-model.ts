// Fee and interest disclosure on /applications/:id (RBI 101N; migration 0174). Rules only, no rendering: the form, its errors and the
// request body. Without figures the server copies them from the latest lender match for the lender; the figures are typed in only when
// the lender has no eligible match result (or quoted others).
import { RecordFeeDisclosureSchema, type FeeDisclosureChannel, type LenderMatchRun } from '@dsa/contracts';

export const DISCLOSURE_CHANNEL_OPTIONS: readonly { value: FeeDisclosureChannel; label: string }[] = [
  { value: 'IN_PERSON', label: 'In person' },
  { value: 'PHONE', label: 'Phone call' },
  { value: 'VIDEO_CALL', label: 'Video call' },
  { value: 'EMAIL', label: 'E-mail' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'SMS', label: 'SMS' },
];

export interface DisclosureForm {
  lenderId: string;
  channel: FeeDisclosureChannel;
  evidenceRef: string;
  otherCharges: string;
  /** Type the figures instead of copying them from the lender match. */
  manual: boolean;
  rateMinPercent: string;
  rateMaxPercent: string;
  processingFeePercent: string;
  processingFeeRupees: string;
}

export const emptyDisclosureForm = (lenderId = ''): DisclosureForm => ({
  lenderId,
  channel: 'IN_PERSON',
  evidenceRef: '',
  otherCharges: '',
  manual: false,
  rateMinPercent: '',
  rateMaxPercent: '',
  processingFeePercent: '',
  processingFeeRupees: '',
});

/** The lenders of the latest match whose figures can be copied: an Eligible result, or a Not eligible one a manager overrode. */
export function matchedLenders(
  run: LenderMatchRun | null | undefined,
): { lenderId: string; label: string }[] {
  const seen = new Set<string>();
  const out: { lenderId: string; label: string }[] = [];
  for (const r of run?.results ?? []) {
    if (!(r.outcome === 'ELIGIBLE' || r.override) || seen.has(r.lenderId)) continue;
    seen.add(r.lenderId);
    out.push({ lenderId: r.lenderId, label: `${r.lenderName} — ${r.productName}` });
  }
  return out;
}

const percentToBps = (v: string): number | null => {
  const n = Number(v.trim());
  return v.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : null;
};
const rupeesToMoney = (v: string) => {
  const n = Number(v.trim().replace(/,/g, ''));
  return v.trim() !== '' && Number.isFinite(n) && n >= 0 ? { amount: n.toFixed(2), currency: 'INR' } : null;
};

export function disclosureBody(form: DisclosureForm): Record<string, unknown> {
  const body: Record<string, unknown> = {
    lenderId: form.lenderId,
    channel: form.channel,
    evidenceRef: form.evidenceRef.trim(),
  };
  if (form.otherCharges.trim()) body.otherCharges = form.otherCharges.trim();
  if (form.manual) {
    body.terms = {
      rateMinBps: percentToBps(form.rateMinPercent),
      rateMaxBps: percentToBps(form.rateMaxPercent),
      processingFeeBps: percentToBps(form.processingFeePercent),
      processingFee: rupeesToMoney(form.processingFeeRupees),
    };
  }
  return body;
}

/** The form's errors by field. */
export function disclosureFormErrors(form: DisclosureForm): Partial<Record<keyof DisclosureForm, string>> {
  const errors: Partial<Record<keyof DisclosureForm, string>> = {};
  if (!form.lenderId) errors.lenderId = 'Choose the banking partner whose terms were shown.';
  if (form.manual) {
    const min = percentToBps(form.rateMinPercent);
    const max = percentToBps(form.rateMaxPercent);
    if (min === null) errors.rateMinPercent = 'Enter the lowest rate, 0 to 100 %.';
    if (max === null) errors.rateMaxPercent = 'Enter the highest rate, 0 to 100 %.';
    if (min !== null && max !== null && max < min)
      errors.rateMaxPercent = 'The highest rate cannot be below the lowest.';
    if (form.processingFeePercent.trim() && percentToBps(form.processingFeePercent) === null)
      errors.processingFeePercent = 'Enter a percentage from 0 to 100.';
    if (form.processingFeeRupees.trim() && rupeesToMoney(form.processingFeeRupees) === null)
      errors.processingFeeRupees = 'Enter an amount in rupees.';
  }
  const parsed = RecordFeeDisclosureSchema.safeParse(disclosureBody(form));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? '');
      if (field === 'evidenceRef' && !errors.evidenceRef)
        errors.evidenceRef =
          'Say where the proof is kept (3-512 characters, no identity or account numbers).';
      if (field === 'otherCharges' && !errors.otherCharges)
        errors.otherCharges = 'Up to 500 characters, no identity or account numbers.';
    }
  }
  return errors;
}
