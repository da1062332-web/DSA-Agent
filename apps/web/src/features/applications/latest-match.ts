// The newest lender match run of an application, or null when none has been run (owner: Bhushan; 2026-12-15). The API answers 204 with no
// body for "none yet", which the shared client returns as undefined; a query must never return undefined, so this turns it into null.
// A 404 is still read as "none" for an API that has not been updated, and `alsoNullOn` lets a caller treat other refusals the same way.
import type { LenderMatchRun } from '@dsa/contracts';
import { ApiError, apiFetch } from '../../api/client';

export async function fetchLatestLenderMatch(
  base: string,
  alsoNullOn: readonly number[] = [],
): Promise<LenderMatchRun | null> {
  try {
    return (await apiFetch<LenderMatchRun | undefined>(`${base}/latest`)) ?? null;
  } catch (e) {
    if (e instanceof ApiError && (e.httpStatus === 404 || alsoNullOn.includes(e.httpStatus))) return null;
    throw e;
  }
}
