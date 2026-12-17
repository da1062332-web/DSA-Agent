// F-05 lender status from email (Prathamesh's lane, built by Dipanshu): the inbox, each lender's rule and the review queue (API-LEM-001..009).
import type {
  DeclineReasonCode,
  InboundLenderEmail,
  LenderEmailInbox,
  LenderEmailInboxSecret,
  LenderEmailRule,
  LenderEmailServiceState,
  LenderEmailStatus,
  PutLenderEmailRule,
} from '@dsa/contracts';
import { ApiError, apiFetch } from '../../api/client';

export const fetchInbox = () => apiFetch<LenderEmailInbox>('/v1/lender-email/inbox');

/** Whether emails can arrive (API-LEM-011): for the reviewers, who may not see the address. */
export const fetchServiceState = () => apiFetch<LenderEmailServiceState>('/v1/lender-email/status');

/** Creates the address, or rotates its secret (version required once it exists). The answer is the only time the secret is shown. */
export const issueInboxSecret = (version: number | null) =>
  apiFetch<LenderEmailInboxSecret>('/v1/lender-email/inbox/secret', {
    method: 'POST',
    body: {},
    ...(version !== null ? { version } : {}),
  });

export const setInboxActive = (active: boolean, version: number) =>
  apiFetch<LenderEmailInbox>('/v1/lender-email/inbox', { method: 'PUT', body: { active }, version });

/** The lender's rule, or null when it has none yet. */
export async function fetchEmailRule(lenderId: string): Promise<LenderEmailRule | null> {
  try {
    // 204: no rule yet.
    return (await apiFetch<LenderEmailRule | undefined>(`/v1/lenders/${lenderId}/email-rule`)) ?? null;
  } catch (e) {
    if (e instanceof ApiError && e.httpStatus === 404) return null;
    throw e;
  }
}

export const putEmailRule = (lenderId: string, input: PutLenderEmailRule, version?: number) =>
  apiFetch<LenderEmailRule>(`/v1/lenders/${lenderId}/email-rule`, {
    method: 'PUT',
    body: input,
    ...(version !== undefined ? { version } : {}),
  });

export interface LenderEmailPage {
  data: InboundLenderEmail[];
  meta: { nextCursor: string | null; limit: number };
}

export const fetchLenderEmails = (q: {
  state?: string;
  lenderId?: string;
  cursor?: string;
  limit?: number;
}) => apiFetch<LenderEmailPage>('/v1/lender-emails', { query: { ...q, limit: q.limit ?? 50 } });

export const acceptLenderEmail = (
  email: Pick<InboundLenderEmail, 'id' | 'version'>,
  input: { caseId?: string; status?: LenderEmailStatus; declineReasonCode?: DeclineReasonCode },
) =>
  apiFetch<InboundLenderEmail>(`/v1/lender-emails/${email.id}/accept`, {
    method: 'POST',
    body: input,
    version: email.version,
  });

export const rejectLenderEmail = (email: Pick<InboundLenderEmail, 'id' | 'version'>) =>
  apiFetch<InboundLenderEmail>(`/v1/lender-emails/${email.id}/reject`, {
    method: 'POST',
    body: {},
    version: email.version,
  });

/** A made-up email, for testing and demonstration (API-LEM-012): read against the same rules, never verified, never applied by itself. */
export const simulateLenderEmail = (input: { from: string; subject: string; text: string }) =>
  apiFetch<InboundLenderEmail>('/v1/lender-email/simulate', { method: 'POST', body: input });

/** What each outcome means to the person reading the queue. */
export const OUTCOME_TEXT: Record<InboundLenderEmail['outcome'], string> = {
  APPLIED_AUTOMATICALLY: 'Applied automatically',
  APPLIED_BY_REVIEW: 'Applied after review',
  REJECTED_BY_REVIEW: 'Rejected after review',
  NO_RULE: 'No banking partner rule matched the sender',
  AMBIGUOUS_RULE: "More than one banking partner's rule matched",
  NO_REFERENCE: 'No banking partner reference found',
  AMBIGUOUS_REFERENCE: 'Several different references found',
  NO_STATUS: 'No status word found',
  AMBIGUOUS_STATUS: 'Words for more than one status found',
  NO_CASE: 'No case of this banking partner carries the reference',
  NOT_AUTOMATIC: "The banking partner's rule asks for review",
  SENDER_NOT_VERIFIED: 'We could not confirm this e-mail really came from the banking partner',
  STATUS_NEEDS_REVIEW: 'An approval or rejection is always reviewed by a person',
  ALREADY_IN_STATUS: 'The case is already in this status',
  TRANSITION_REFUSED: 'The case cannot move to this status from where it is',
  APPLY_FAILED: 'The case could not be moved',
};

export const DECLINE_REASON_TEXT: Record<DeclineReasonCode, string> = {
  POLICY: 'Banking partner policy',
  INCOME: 'Income',
  CREDIT_HISTORY: 'Credit history',
  DOCUMENTATION: 'Documentation',
  LOCATION: 'Location',
  CUSTOMER_DECLINED: 'Customer declined',
  OTHER: 'Other',
};

export const STATUS_TEXT: Record<LenderEmailStatus, string> = {
  UNDER_PROCESSING: 'Under processing (logged in)',
  QUERY_RAISED: 'Query raised',
  SANCTIONED: 'Approved',
  REJECTED: 'Rejected',
};
