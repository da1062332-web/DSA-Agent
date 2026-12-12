// The calls behind the lender API connection card (P4-11): API-LAC-001, API-LAC-002 and API-LAC-003. A lender with no connection answers 404, which the card
// shows as "no connection yet", not as an error.
import type {
  LenderApiConnectionResource,
  LenderApiTestResult,
  PutLenderApiConnectionInput,
} from '@dsa/contracts';
import { ApiError, apiRequest } from '../../api/client';

export interface LoadedConnection {
  resource: LenderApiConnectionResource | null;
}

/** The lender's connection, or null when it has none. Any other failure is thrown (the card shows it with a Retry). */
export async function loadLenderApiConnection(lenderId: string): Promise<LoadedConnection> {
  try {
    const { data } = await apiRequest<LenderApiConnectionResource>(
      `/v1/lenders/${encodeURIComponent(lenderId)}/api-connection`,
    );
    // 204: the partner has no connection yet.
    return { resource: data ?? null };
  } catch (err) {
    if (err instanceof ApiError && err.httpStatus === 404 && err.code === 'NOT_FOUND')
      return { resource: null };
    throw err;
  }
}

/** Creates the connection (no version) or replaces it (the version it was loaded at). */
export const saveLenderApiConnection = (
  lenderId: string,
  body: PutLenderApiConnectionInput,
  version: number | null,
) =>
  apiRequest<LenderApiConnectionResource>(`/v1/lenders/${encodeURIComponent(lenderId)}/api-connection`, {
    method: 'PUT',
    body,
    ...(version === null ? {} : { version }),
  }).then((r) => r.data);

export const testLenderApiConnection = (lenderId: string, idempotencyKey: string) =>
  apiRequest<LenderApiTestResult>(`/v1/lenders/${encodeURIComponent(lenderId)}/api-connection/test`, {
    method: 'POST',
    body: {},
    idempotencyKey,
  }).then((r) => r.data);
