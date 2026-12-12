// P4-12 support desk, the pure part (owner: Dipanshu). Labels, the SLA badge, the form check and the request body. The API re-checks
// everything; these give the answer before the request is sent.
import {
  SupportTicketCreateSchema,
  freeTextNoS3,
  type SupportIssueType,
  type SupportPriority,
  type SupportReferenceType,
  type SupportTicket,
  type SupportTicketStatus,
} from '@dsa/contracts';

export const ISSUE_LABELS: Record<SupportIssueType, string> = {
  BUG: 'Something is broken',
  DATA_FIX: 'Wrong data needs fixing',
  ACCESS: 'Access or permission',
  LENDER_INTEGRATION: 'Banking partner connection or submission',
  HOW_TO: 'How do I…',
  OTHER: 'Other',
};

export const PRIORITY_LABELS: Record<SupportPriority, string> = {
  P1: 'P1 · work is blocked',
  P2: 'P2 · slowed down',
  P3: 'P3 · can wait',
};

export const STATUS_LABELS: Record<SupportTicketStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In progress',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};

export const REFERENCE_LABELS: Record<SupportReferenceType, string> = {
  LEAD: 'Lead',
  CUSTOMER: 'Customer',
  LOAN_APPLICATION: 'Application',
  LENDER_CASE: 'Banking partner case',
  LENDER: 'Banking partner',
  GENERAL: 'General',
};

/** The page a ticket's record opens on, or null for GENERAL. */
export function recordPath(type: SupportReferenceType, id: string | null): string | null {
  if (!id) return null;
  const base: Record<SupportReferenceType, string | null> = {
    LEAD: '/leads',
    CUSTOMER: '/customers',
    LOAN_APPLICATION: '/applications',
    LENDER_CASE: '/lender-cases',
    LENDER: '/lenders',
    GENERAL: null,
  };
  const b = base[type];
  return b ? `${b}/${encodeURIComponent(id)}` : null;
}

export type BadgeColor = 'default' | 'success' | 'warning' | 'error' | 'info';

/** The SLA badge: breached in red, due within an hour in amber, otherwise the time left; finished tickets show their status. */
export function slaBadge(
  t: Pick<SupportTicket, 'status' | 'dueAt' | 'breachedAt'>,
  now: Date = new Date(),
): {
  label: string;
  color: BadgeColor;
} {
  if (t.status === 'RESOLVED' || t.status === 'CLOSED') {
    return {
      label: t.breachedAt ? 'Done · SLA missed' : 'Done in SLA',
      color: t.breachedAt ? 'warning' : 'success',
    };
  }
  const left = new Date(t.dueAt).getTime() - now.getTime();
  if (t.breachedAt || left <= 0) return { label: 'SLA breached', color: 'error' };
  const mins = Math.floor(left / 60_000);
  if (mins < 60) return { label: `Due in ${mins} min`, color: 'warning' };
  const hours = Math.floor(mins / 60);
  if (hours < 48) return { label: `Due in ${hours} h`, color: 'info' };
  return { label: `Due in ${Math.floor(hours / 24)} days`, color: 'default' };
}

export interface ReportForm {
  issueType: SupportIssueType | '';
  priority: SupportPriority;
  title: string;
  description: string;
}

export const EMPTY_REPORT: ReportForm = { issueType: '', priority: 'P3', title: '', description: '' };

export interface ReportTarget {
  referenceType: SupportReferenceType;
  referenceId?: string | null;
  /** The record's status now, e.g. SUBMITTED. Anything that is not a status code is left out. */
  stage?: string | null;
}

/** POST /v1/support-tickets body. */
export function reportBody(f: ReportForm, target: ReportTarget) {
  const stage = target.stage && /^[A-Z][A-Z0-9_]{0,59}$/.test(target.stage) ? target.stage : null;
  return {
    referenceType: target.referenceType,
    referenceId: target.referenceType === 'GENERAL' ? null : (target.referenceId ?? null),
    stageAtReport: stage,
    issueType: f.issueType,
    priority: f.priority,
    title: f.title.trim(),
    description: f.description.trim(),
  };
}

/** Field problems of the form, the same rules as the API (including no PAN, Aadhaar or account numbers in the text). */
export function reportProblems(
  f: ReportForm,
  target: ReportTarget,
): Partial<Record<keyof ReportForm, string>> {
  const out: Partial<Record<keyof ReportForm, string>> = {};
  if (!f.issueType) out.issueType = 'Choose what kind of problem it is.';
  const parsed = SupportTicketCreateSchema.safeParse(reportBody(f, target));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === 'title' || field === 'description') {
        out[field] ??=
          issue.code === 'custom'
            ? 'Leave out PAN, Aadhaar, account numbers and dates of birth.'
            : field === 'title'
              ? 'Give a short title (3 to 120 characters).'
              : 'Describe what happened (3 to 2000 characters).';
      }
    }
  }
  return out;
}

/** Root cause check before resolving: 5 to 1000 characters, no identity numbers. */
export function rootCauseProblem(text: string): string | null {
  const t = text.trim();
  if (t.length < 5) return 'Say what caused the problem (at least 5 characters).';
  if (t.length > 1000) return 'Keep the root cause under 1000 characters.';
  return freeTextNoS3(t) ? 'Leave out PAN, Aadhaar, account numbers and dates of birth.' : null;
}

/** The moves offered on a ticket, with their button text. Resolving opens the root-cause dialog. */
export function nextMoves(status: SupportTicketStatus): { to: SupportTicketStatus; label: string }[] {
  switch (status) {
    case 'OPEN':
      return [
        { to: 'IN_PROGRESS', label: 'Start' },
        { to: 'RESOLVED', label: 'Resolve' },
      ];
    case 'IN_PROGRESS':
      return [{ to: 'RESOLVED', label: 'Resolve' }];
    case 'RESOLVED':
      return [
        { to: 'CLOSED', label: 'Close' },
        { to: 'IN_PROGRESS', label: 'Reopen' },
      ];
    case 'CLOSED':
      return [];
  }
}
