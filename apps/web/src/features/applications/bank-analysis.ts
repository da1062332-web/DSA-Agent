// Bank-statement analysis on the loan file (task P4-15, checklist 7.5; owner Vaibhav). API calls and the pure display helpers the
// Banking card uses. The API returns money as { amount, currency } and only the last four account digits; nothing here sees more.
import type { BankAnalysis, DocumentResource, Money } from '@dsa/contracts';
import type { ChecklistResponse } from '../documents/model';
import { ApiError, apiFetch } from '../../api/client';

export type { BankAnalysis };

/** The latest analysis of the application, or null when there is none yet (the API answers 404 for both "none" and "not yours"). */
export async function fetchLatestBankAnalysis(applicationId: string): Promise<BankAnalysis | null> {
  try {
    return await apiFetch<BankAnalysis>(
      `/v1/applications/${encodeURIComponent(applicationId)}/bank-analyses/latest`,
    );
  } catch (err) {
    if (err instanceof ApiError && err.httpStatus === 404) return null;
    throw err;
  }
}

export const startBankAnalysis = (
  applicationId: string,
  documentVersionIds: string[],
  idempotencyKey: string,
) =>
  apiFetch<BankAnalysis>(`/v1/applications/${encodeURIComponent(applicationId)}/bank-analyses`, {
    method: 'POST',
    body: { documentVersionIds },
    idempotencyKey,
  });

/** A statement the user can pick: the current version of a bank-statement document on the file, scanned clean. */
export interface StatementChoice {
  versionId: string;
  fileName: string;
  uploadedAt: string;
}

/** Bank-statement documents of the checklist, as the current clean version of each. Unscanned or quarantined files are left out. */
export async function fetchStatementChoices(applicationId: string): Promise<StatementChoice[]> {
  const checklist = await apiFetch<ChecklistResponse>(
    `/v1/applications/${encodeURIComponent(applicationId)}/checklist`,
  );
  const ids = [
    ...new Set(
      checklist.data
        .filter((i) => i.documentTypeCode === 'BANK_STATEMENT' && i.documentId)
        .map((i) => i.documentId!),
    ),
  ];
  const docs = await Promise.all(
    ids.map((id) => apiFetch<DocumentResource>(`/v1/documents/${encodeURIComponent(id)}`)),
  );
  return statementChoicesOf(docs);
}

export function statementChoicesOf(docs: DocumentResource[]): StatementChoice[] {
  const out: StatementChoice[] = [];
  for (const d of docs) {
    if (d.status !== 'ACTIVE' || d.documentTypeCode !== 'BANK_STATEMENT') continue;
    const v = d.versions.find((x) => x.id === d.currentVersionId);
    if (v && v.scanStatus === 'CLEAN')
      out.push({ versionId: v.id, fileName: v.fileName, uploadedAt: v.createdAt });
  }
  return out;
}

/** Whole rupees in the Indian grouping: { amount: '42300.00' } -> '₹42,300'. Null when missing. */
export function rupees(value: Money | null | undefined): string | null {
  if (!value || !/^\d+(\.\d+)?$/.test(value.amount)) return null;
  const n = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(
    Math.round(Number(value.amount)),
  );
  return value.currency === 'INR' ? `₹${n}` : `${value.currency} ${n}`;
}

/** The one-line headline of a completed analysis, e.g. "Avg balance ₹42,300, 3 bounces". */
export function headline(a: BankAnalysis): string | null {
  if (a.status !== 'COMPLETED' || !a.summary) return null;
  const n = a.summary.bounceCount;
  return `Avg balance ${rupees(a.summary.averageBalance)}, ${n} ${n === 1 ? 'bounce' : 'bounces'}`;
}

export const STATUS_LABEL: Record<BankAnalysis['status'], string> = {
  REQUESTED: 'Requested',
  SUBMITTED: 'In progress',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
};

/** Fixed failure codes in words. An unknown code shows as a generic failure, never as raw vendor text. */
const FAILURE_LABEL: Record<string, string> = {
  STATEMENT_UNREADABLE: 'The statement could not be read.',
  PASSWORD_PROTECTED: 'The statement is password protected.',
  PERIOD_TOO_SHORT: 'The statements cover too short a period.',
  UNSUPPORTED_BANK: 'This bank is not supported by the provider.',
  UNRECOGNIZED_RESPONSE: 'The provider returned a result that could not be used.',
  PROVIDER_ERROR: 'The provider could not complete the analysis.',
  PROVIDER_TIMEOUT: 'The provider did not finish in time.',
};
export const failureText = (code: string | null) => (code && FAILURE_LABEL[code]) || 'The analysis failed.';

/**
 * Whether the primary customer has a live bank-statement analysis consent (TC-WF3-011 / TC-WF3-024): the same test the API makes before
 * it starts an analysis. "unknown" when the consents are not read yet (or cannot be read here); the server still decides on Start.
 */
export function bankConsentState(
  consents: { purpose: string; status: string; expiresAt: string | null }[] | undefined,
  now: number = Date.now(),
): 'unknown' | 'present' | 'missing' {
  if (!consents) return 'unknown';
  const live = consents.some(
    (c) =>
      c.purpose === 'BANK_STATEMENT_ANALYSIS' &&
      c.status === 'ACTIVE' &&
      (c.expiresAt === null || Date.parse(c.expiresAt) > now),
  );
  return live ? 'present' : 'missing';
}
