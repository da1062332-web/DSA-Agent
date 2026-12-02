// The calls behind the live status badge (P4-11): API-LAC-004 and API-LAC-005.
import type { LenderCaseApiStatus } from '@dsa/contracts';
import { apiFetch } from '../../api/client';

export const fetchLenderCaseApiStatus = (caseId: string) =>
  apiFetch<LenderCaseApiStatus>(`/v1/lender-cases/${encodeURIComponent(caseId)}/api-status`);

/** Books the push again. The same key on a retry of the same click books it once. */
export const pushLenderCaseAgain = (caseId: string, idempotencyKey: string) =>
  apiFetch<{ queued: true }>(`/v1/lender-cases/${encodeURIComponent(caseId)}/api-push`, {
    method: 'POST',
    body: {},
    idempotencyKey,
  });
