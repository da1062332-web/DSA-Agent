// Manual test report 2026-12-02, LND-04 / DEF-10: creating a valid product failed with 422 VALIDATION_ERROR UNRECOGNIZED_KEYS. The screen
// sent the terms (amounts as numbers, tenureMin/tenureMax) on POST /v1/products, which takes the product fields only, and the same wrong
// shape on POST /v1/products/{id}/versions. These tests pin the shapes the API's strict schemas accept.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client', () => ({ apiFetch: vi.fn() }));

import { apiFetch } from '../../api/client';
import {
  createProduct,
  createProductVersion,
  formatFeeText,
  formatRateText,
  toIsoDateTime,
  toVersionBody,
  updateProductStatus,
} from './api';

const mocked = vi.mocked(apiFetch);
const product = {
  lenderId: 'lnd_01',
  name: 'Home Loan Prime',
  category: 'HL' as const,
  applicantTypes: ['SALARIED'],
  secured: true,
  amountMin: 500000,
  amountMax: 50000000,
  tenureMin: 12,
  tenureMax: 240,
  illustrativeRateText: '8.50% - 11.00% p.a.',
  feeText: '0.5% + GST',
};

beforeEach(() => mocked.mockReset());

describe('product requests the API accepts (DEF-10)', () => {
  it('TEST-UI-PRD-API-01 a product is created with its own fields only, then version 1 carries the terms', async () => {
    mocked.mockResolvedValueOnce({ id: 'prd_01' }).mockResolvedValueOnce({ id: 'prv_01', versionNo: 1 });
    await createProduct(product);
    expect(mocked).toHaveBeenNthCalledWith(1, '/v1/products', {
      method: 'POST',
      body: {
        lenderId: 'lnd_01',
        name: 'Home Loan Prime',
        category: 'HL',
        applicantTypes: ['SALARIED'],
        secured: true,
      },
    });
    expect(mocked).toHaveBeenNthCalledWith(2, '/v1/products/prd_01/versions', {
      method: 'POST',
      body: {
        amountMin: '500000.00',
        amountMax: '50000000.00',
        currency: 'INR',
        tenureMinMonths: 12,
        tenureMaxMonths: 240,
        illustrativeRateText: '8.50% - 11.00% p.a.',
        feeText: '0.5% + GST',
      },
    });
  });

  it('TEST-UI-PRD-API-02 terms refused after the product was made say so', async () => {
    mocked
      .mockResolvedValueOnce({ id: 'prd_02' })
      .mockRejectedValueOnce(new Error('amountMax must be at least amountMin.'));
    await expect(createProduct(product)).rejects.toThrow(/product was created, but its terms were refused/);
  });

  it('TEST-UI-PRD-API-03 a new version sends the date as an ISO date-time and no unknown key', async () => {
    mocked.mockResolvedValueOnce({ id: 'prv_02', versionNo: 2 });
    await createProductVersion('prd_01', {
      effectiveFrom: '2026-12-15',
      amountMin: 100000,
      amountMax: 900000,
      tenureMin: 6,
      tenureMax: 60,
    });
    const body = mocked.mock.calls[0]![1]!.body as Record<string, unknown>;
    expect(body.effectiveFrom).toBe('2026-12-15T00:00:00.000Z');
    expect(Object.keys(body).sort()).toEqual([
      'amountMax',
      'amountMin',
      'currency',
      'effectiveFrom',
      'tenureMaxMonths',
      'tenureMinMonths',
    ]);
    expect(toVersionBody({ ...product }).amountMin).toBe('500000.00');
    expect(toIsoDateTime('2026-12-15T10:30:00Z')).toBe('2026-12-15T10:30:00.000Z');
  });

  it('TEST-UI-PRD-API-04 a status change sends the product version (If-Match) and, to deactivate, the reason', async () => {
    mocked.mockResolvedValueOnce({ id: 'prd_01', status: 'INACTIVE' });
    await updateProductStatus('prd_01', 'INACTIVE', 3, 'Lender withdrew the scheme');
    expect(mocked).toHaveBeenCalledWith('/v1/products/prd_01/status', {
      method: 'POST',
      version: 3,
      body: { status: 'INACTIVE', reason: 'Lender withdrew the scheme' },
    });
  });

  it('TEST-UI-PRD-API-05 bare numbers in rate and fee text are formatted automatically, while custom text stays intact', () => {
    expect(formatRateText('20')).toBe('20% p.a.');
    expect(formatRateText('8.5 - 11')).toBe('8.5% - 11% p.a.');
    expect(formatRateText('8.50% - 11.00% p.a.')).toBe('8.50% - 11.00% p.a.');
    expect(formatFeeText('2')).toBe('2%');
    expect(formatFeeText('0.5')).toBe('0.5%');
    expect(formatFeeText('1500')).toBe('₹1500');
    expect(formatFeeText('0.5% + GST')).toBe('0.5% + GST');

    const body = toVersionBody({
      ...product,
      illustrativeRateText: '20',
      feeText: '2',
    });
    expect(body.illustrativeRateText).toBe('20% p.a.');
    expect(body.feeText).toBe('2%');
  });
});
