// TEST-LMR-WEB-LATEST: "no run yet" reads as null, whether the API answers 204 (now) or 404 (older). Synthetic data only.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientModule from '../../api/client';
import { fetchLatestLenderMatch } from './latest-match';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof clientModule>('../../api/client');
  return { ...actual, apiFetch: vi.fn() };
});
const apiFetch = vi.mocked(clientModule.apiFetch);
const { ApiError } = clientModule;

const BASE = '/v1/applications/app_x/lender-matches';
const failure = (status: number) => new ApiError('X', status, 'x');

describe('TEST-LMR-WEB-LATEST fetchLatestLenderMatch', () => {
  beforeEach(() => apiFetch.mockReset());

  it('TEST-LMR-WEB-LATEST-01 a run is returned as it came; a 204 (undefined) is null', async () => {
    const run = { id: 'lmr_1' };
    apiFetch.mockResolvedValueOnce(run);
    expect(await fetchLatestLenderMatch(BASE)).toBe(run);
    expect(apiFetch).toHaveBeenLastCalledWith(`${BASE}/latest`);
    apiFetch.mockResolvedValueOnce(undefined);
    expect(await fetchLatestLenderMatch(BASE)).toBeNull();
  });

  it('TEST-LMR-WEB-LATEST-02 a 404 from an API not yet updated is still null; any other error is thrown', async () => {
    apiFetch.mockRejectedValueOnce(failure(404));
    expect(await fetchLatestLenderMatch(BASE)).toBeNull();
    apiFetch.mockRejectedValueOnce(failure(500));
    await expect(fetchLatestLenderMatch(BASE)).rejects.toMatchObject({ httpStatus: 500 });
    apiFetch.mockRejectedValueOnce(failure(403));
    await expect(fetchLatestLenderMatch(BASE)).rejects.toMatchObject({ httpStatus: 403 });
  });

  it('TEST-LMR-WEB-LATEST-03 a caller can also treat 403 as "none" (the fee disclosure card does)', async () => {
    apiFetch.mockRejectedValueOnce(failure(403));
    expect(await fetchLatestLenderMatch(BASE, [403])).toBeNull();
  });
});
