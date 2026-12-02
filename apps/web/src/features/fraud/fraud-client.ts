// The calls behind the fraud and risk check screens (P4-16): API-FRD-001, 003, 004, 005, 006 and 007.
import type {
  CreateNegativeListEntryInput,
  FraudCheckOverrideResult,
  FraudCheckResource,
  NegativeListEntryResource,
  NegativeListKind,
} from '@dsa/contracts';
import { ApiError, apiFetch } from '../../api/client';

const app = (id: string) => `/v1/applications/${encodeURIComponent(id)}`;

/** The latest check of an application, or null when none has been run (404). Any other failure is thrown, for the card to show with a Retry. */
export async function loadLatestFraudCheck(applicationId: string): Promise<FraudCheckResource | null> {
  try {
    return await apiFetch<FraudCheckResource>(`${app(applicationId)}/fraud-check`);
  } catch (err) {
    if (err instanceof ApiError && err.httpStatus === 404 && /No fraud check/.test(err.message)) return null;
    throw err;
  }
}

export const runFraudCheck = (applicationId: string, idempotencyKey: string) =>
  apiFetch<FraudCheckResource>(`${app(applicationId)}/fraud-checks`, {
    method: 'POST',
    body: {},
    idempotencyKey,
  });

export const overrideFraudCheck = (
  applicationId: string,
  checkId: string,
  version: number,
  reason: string,
  idempotencyKey: string,
) =>
  apiFetch<FraudCheckOverrideResult>(
    `${app(applicationId)}/fraud-checks/${encodeURIComponent(checkId)}/override`,
    {
      method: 'POST',
      body: { reason },
      version,
      idempotencyKey,
    },
  );

export interface NegativeListPage {
  data: NegativeListEntryResource[];
  meta: { nextCursor: string | null; limit: number };
}

export const loadNegativeList = (q: {
  active?: boolean;
  kind?: NegativeListKind;
  cursor?: string;
  limit?: number;
}) =>
  apiFetch<NegativeListPage>('/v1/fraud/negative-list', {
    query: {
      active: q.active === undefined ? undefined : String(q.active),
      kind: q.kind,
      cursor: q.cursor,
      limit: q.limit ?? 50,
    },
  });

/** The value is sent once and is not kept: the caller clears it when the request is made. */
export const addNegativeEntry = (body: CreateNegativeListEntryInput, idempotencyKey: string) =>
  apiFetch<NegativeListEntryResource>('/v1/fraud/negative-list', { method: 'POST', body, idempotencyKey });

export const deactivateNegativeEntry = (
  id: string,
  version: number,
  reason: string,
  idempotencyKey: string,
) =>
  apiFetch<NegativeListEntryResource>(`/v1/fraud/negative-list/${encodeURIComponent(id)}/deactivate`, {
    method: 'POST',
    body: { reason },
    version,
    idempotencyKey,
  });
