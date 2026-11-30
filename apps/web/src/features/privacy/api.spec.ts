// apps/web/src/features/privacy/api.spec.ts — P0-05: the privacy client calls /v1/privacy/*, the one copy of each route. The older
// /v1/compliance/* twins were removed from the API, so a client call to one of them would be a 404.
import type { VerifyConsentInput } from '@dsa/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientModule from '../../api/client';
import { checkConsent, fetchDataSharingRecords, fetchPrivacyStats } from './api';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof clientModule>('../../api/client');
  return { ...actual, apiFetch: vi.fn() };
});
const apiFetch = vi.mocked(clientModule.apiFetch);

describe('P0-05 privacy client: the calls go to /v1/privacy/*', () => {
  beforeEach(() => {
    apiFetch.mockReset();
    apiFetch.mockResolvedValue({});
  });

  it('P0-05 the statistics are read from GET /v1/privacy/stats', async () => {
    await fetchPrivacyStats();

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith('/v1/privacy/stats');
  });

  it('P0-05 the data-sharing register is read from GET /v1/privacy/data-sharing-records, with the filters as the query', async () => {
    await fetchDataSharingRecords({
      limit: 25,
      offset: 50,
      subjectId: 'cust_1',
      purpose: 'LENDER_SUBMISSION',
    });

    expect(apiFetch).toHaveBeenCalledWith('/v1/privacy/data-sharing-records', {
      query: {
        limit: 25,
        offset: 50,
        subjectId: 'cust_1',
        recipientType: undefined,
        purpose: 'LENDER_SUBMISSION',
      },
    });
  });

  it('P0-05 with no filters the register is asked for the first 50', async () => {
    await fetchDataSharingRecords();

    expect(apiFetch).toHaveBeenCalledWith('/v1/privacy/data-sharing-records', {
      query: { limit: 50, offset: 0, subjectId: undefined, recipientType: undefined, purpose: undefined },
    });
  });

  it('P0-05 a consent check is POST /v1/privacy/consent-check with the input as the body', async () => {
    const input = { customerId: 'cust_1', purpose: 'LOAN_PROCESSING' } as VerifyConsentInput;

    await checkConsent(input);

    expect(apiFetch).toHaveBeenCalledWith('/v1/privacy/consent-check', { method: 'POST', body: input });
  });

  it('P0-05 no call goes to a /v1/compliance path', async () => {
    await fetchPrivacyStats();
    await fetchDataSharingRecords();
    await checkConsent({ customerId: 'cust_1', purpose: 'CONTACT' } as VerifyConsentInput);

    for (const call of apiFetch.mock.calls) {
      expect(String(call[0])).not.toContain('/compliance/');
      expect(String(call[0])).toMatch(/^\/v1\/privacy\//);
    }
  });
});
