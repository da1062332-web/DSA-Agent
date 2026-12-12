// The DPDP breach register on the Privacy page (migration 0176). Rules only: labels, the form bodies and their errors. The API applies
// the same rules (contracts data-breach.ts).
import type { BREACH_DATA_CATEGORIES } from '@dsa/contracts';
import {
  RecordDataBreachSchema,
  UpdateDataBreachSchema,
  type BreachStatus,
  type DataBreach,
} from '@dsa/contracts';

export const SEVERITY_LABEL: Record<DataBreach['severity'], string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};
export const CATEGORY_LABEL: Record<(typeof BREACH_DATA_CATEGORIES)[number], string> = {
  IDENTITY: 'Identity (PAN, Aadhaar, DOB)',
  CONTACT: 'Contact (mobile, e-mail, address)',
  FINANCIAL: 'Financial (income, bank)',
  DOCUMENTS: 'Uploaded documents',
  CREDIT: 'Credit reports',
  OTHER: 'Other',
};
export const STATUS_LABEL: Record<BreachStatus, string> = {
  DETECTED: 'Detected',
  CONTAINED: 'Contained',
  CLOSED: 'Closed',
};
export const NOTICE_FIELDS = [
  { field: 'boardIntimatedAt', label: 'Board intimated' },
  { field: 'boardReportAt', label: 'Detailed report to the Board (72 h)' },
  { field: 'principalsNotifiedAt', label: 'Affected people told' },
  { field: 'lendersNotifiedAt', label: 'Banking partners told' },
] as const;
export type NoticeField = (typeof NOTICE_FIELDS)[number]['field'];

export interface BreachForm {
  title: string;
  description: string;
  severity: DataBreach['severity'];
  dataCategories: string[];
  affectedEstimate: string;
  detectedAt: string; // datetime-local
}
export const emptyBreachForm = (): BreachForm => ({
  title: '',
  description: '',
  severity: 'MEDIUM',
  dataCategories: [],
  affectedEstimate: '',
  detectedAt: '',
});

/** A datetime-local value (the device's zone) as an ISO instant, or undefined when empty. */
export const localToIso = (v: string): string | undefined => (v ? new Date(v).toISOString() : undefined);

export function breachBody(f: BreachForm): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: f.title.trim(),
    description: f.description.trim(),
    severity: f.severity,
    dataCategories: f.dataCategories,
  };
  if (f.affectedEstimate.trim() !== '') body.affectedEstimate = Number(f.affectedEstimate);
  const detected = localToIso(f.detectedAt);
  if (detected) body.detectedAt = detected;
  return body;
}

export function breachFormErrors(f: BreachForm): Partial<Record<keyof BreachForm, string>> {
  const errors: Partial<Record<keyof BreachForm, string>> = {};
  if (f.affectedEstimate.trim() !== '' && !/^\d+$/.test(f.affectedEstimate.trim()))
    errors.affectedEstimate = 'A whole number, or leave it empty if not known yet.';
  const parsed = RecordDataBreachSchema.safeParse(breachBody(f));
  if (!parsed.success) {
    for (const i of parsed.error.issues) {
      const k = String(i.path[0] ?? '') as keyof BreachForm;
      if (!k || errors[k]) continue;
      errors[k] =
        k === 'title'
          ? 'A short title, 5 to 200 characters.'
          : k === 'description'
            ? 'What happened, 10 to 2000 characters, without identity or account numbers.'
            : k === 'dataCategories'
              ? 'Choose at least one kind of data involved.'
              : i.message;
    }
  }
  if (f.detectedAt && new Date(f.detectedAt).getTime() > Date.now() + 60_000)
    errors.detectedAt = 'Cannot be in the future.';
  return errors;
}

export interface UpdateForm {
  status: BreachStatus;
  containmentNote: string;
  closureNote: string;
  notices: Partial<Record<NoticeField, string>>; // datetime-local values for notices not yet recorded
}

export function updateBody(b: DataBreach, f: UpdateForm): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (f.status !== b.status) body.status = f.status;
  if (f.containmentNote.trim() && f.containmentNote.trim() !== (b.containmentNote ?? ''))
    body.containmentNote = f.containmentNote.trim();
  if (f.closureNote.trim()) body.closureNote = f.closureNote.trim();
  for (const { field } of NOTICE_FIELDS) {
    const v = localToIso(f.notices[field] ?? '');
    if (v && !b[field]) body[field] = v;
  }
  return body;
}

export function updateErrors(b: DataBreach, f: UpdateForm): string | null {
  const body = updateBody(b, f);
  if (Object.keys(body).length === 0) return 'Nothing has changed.';
  if (!UpdateDataBreachSchema.safeParse(body).success)
    return 'Notes must be 3 to 1000 characters (closure note at least 10), without identity numbers.';
  return null;
}

/** "2h 15m left", or "overdue by 8h", for the Board report deadline. */
export function deadlineText(b: DataBreach, now: Date = new Date()): string {
  if (b.boardReportAt) return 'Report given';
  const ms = new Date(b.boardReportDueAt).getTime() - now.getTime();
  const h = Math.floor(Math.abs(ms) / 3_600_000);
  const m = Math.floor((Math.abs(ms) % 3_600_000) / 60_000);
  return ms >= 0 ? `${h}h ${m}m left` : `Overdue by ${h}h ${m}m`;
}
