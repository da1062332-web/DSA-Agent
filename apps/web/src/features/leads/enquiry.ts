// Enquiry outcome and reason helpers for the lead screens (owner: Bhushan; task P4-01). Pure functions, unit-tested.
import { REASON_TYPE_LABELS, type ReasonMaster, type ReasonType } from '@dsa/contracts';

/** The reasons a dropdown offers: active ones of the given lists, list by list, in each list's sort order. */
export function pickableReasons(all: ReasonMaster[], types: readonly ReasonType[]): ReasonMaster[] {
  return all
    .filter((r) => r.active && types.includes(r.reasonType))
    .sort(
      (a, b) =>
        types.indexOf(a.reasonType) - types.indexOf(b.reasonType) ||
        a.sortOrder - b.sortOrder ||
        a.label.localeCompare(b.label),
    );
}

/** The text a reason shows on a lead: its label, marked when it has been retired since. */
export function reasonText(all: ReasonMaster[], id: string | null | undefined): string | null {
  if (!id) return null;
  const r = all.find((x) => x.id === id);
  if (!r) return null;
  return r.active ? r.label : `${r.label} (retired)`;
}

/** The dropdown label of a reason when several lists are offered together: "Disqualified · Low CIBIL score". */
export function groupedLabel(r: ReasonMaster, grouped: boolean): string {
  return grouped ? `${REASON_TYPE_LABELS[r.reasonType]} · ${r.label}` : r.label;
}

/** A date and time in India, e.g. "2 Dec 2026, 4:30 pm". */
export function istDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
