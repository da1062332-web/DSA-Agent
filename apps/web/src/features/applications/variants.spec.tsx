// P4-04 product variants on the web (owner: Dipanshu): the form rules and request bodies, and the Loan type and Insurance cards
// rendered with data already in the query cache.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import type { Application } from './ApplicationsPage';
import { InsuranceCard } from './InsuranceCard';
import { ProductVariantCard, canEditVariant } from './ProductVariantCard';
import { VariantFields } from './VariantFields';
import {
  EMPTY_INSURANCE,
  EMPTY_VARIANT,
  inr,
  insuranceBody,
  insuranceProblem,
  rupees,
  variantBody,
  variantFormOf,
  variantProblems,
  type VariantForm,
} from './variants';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const bt: VariantForm = {
  ...EMPTY_VARIANT,
  productVariant: 'BALANCE_TRANSFER',
  existingLenderName: 'Synthetic Finance Ltd',
  outstandingPrincipal: '4,00,000',
  currentEmi: '12500',
  monthsPaid: '18',
};
const app = (over: Partial<Application> = {}): Application => ({
  id: 'app_1',
  customerId: 'cust_1',
  branchId: 'br_1',
  productCategory: 'PL',
  productVersionId: null,
  requestedAmount: '300000.00',
  currency: 'INR',
  tenureMonths: 36,
  purposeCode: null,
  applicantType: 'SALARIED',
  status: 'DRAFT',
  onHold: false,
  holdReason: null,
  holdUntil: null,
  reworkReason: null,
  salesOwnerId: 'usr_1',
  opsOwnerId: null,
  opsQueueId: null,
  version: 3,
  createdAt: '2026-12-01T05:00:00.000Z',
  updatedAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

function setMe(codes: string[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: { id: 'usr_1', grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })) },
    isPending: false,
  } as unknown as ReturnType<typeof useMeModule.useMe>);
}

describe('P4-04 variant forms', () => {
  it('TEST-VAR-WEB-001 a balance transfer needs the lender, both amounts and EMIs paid, and never asks for an account number', () => {
    expect(variantProblems(bt)).toEqual([]);
    expect(
      variantProblems({ ...bt, existingLenderName: '', currentEmi: '0', monthsPaid: 'x' }).map(
        (p) => p.field,
      ),
    ).toEqual(['existingLenderName', 'currentEmi', 'monthsPaid']);
    expect(variantProblems({ ...bt, existingLenderName: 'Bank 004512345678' })[0]!.message).toMatch(
      /no account/,
    );
    const body = variantBody(bt);
    expect(body).toEqual({
      productVariant: 'BALANCE_TRANSFER',
      balanceTransfer: {
        existingLenderName: 'Synthetic Finance Ltd',
        outstandingPrincipal: { amount: '400000.00', currency: 'INR' },
        currentEmi: { amount: '12500.00', currency: 'INR' },
        monthsPaid: 18,
      },
      topUpOfApplicationId: null,
    });
    expect(JSON.stringify(body)).not.toMatch(/account/i);
  });

  it('TEST-VAR-WEB-002 a top-up needs its parent loan; fresh sends no detail; a saved file fills the form back', () => {
    expect(variantProblems({ ...EMPTY_VARIANT, productVariant: 'TOP_UP' })[0]!.field).toBe(
      'topUpOfApplicationId',
    );
    expect(
      variantBody({ ...EMPTY_VARIANT, productVariant: 'TOP_UP', topUpOfApplicationId: 'app_9' }),
    ).toEqual({
      productVariant: 'TOP_UP',
      topUpOfApplicationId: 'app_9',
      balanceTransfer: null,
    });
    expect(variantBody(EMPTY_VARIANT)).toEqual({
      productVariant: 'FRESH',
      balanceTransfer: null,
      topUpOfApplicationId: null,
    });
    const saved = variantFormOf({
      productVariant: 'BALANCE_TRANSFER',
      balanceTransfer: {
        existingLenderName: 'Synthetic Finance Ltd',
        outstandingPrincipal: { amount: '400000.00', currency: 'INR' },
        currentEmi: { amount: '12500.00', currency: 'INR' },
        monthsPaid: 18,
      },
    });
    expect(saved).toMatchObject({ outstandingPrincipal: '400000', currentEmi: '12500', monthsPaid: '18' });
    expect(canEditVariant('DRAFT')).toBe(true);
    expect(canEditVariant('SUBMITTED')).toBe(false);
  });

  it('TEST-VAR-WEB-003 rupee amounts and insurance lines', () => {
    expect(rupees('3,00,000')).toBe('300000.00');
    expect(rupees('₹ 8500.5')).toBe('8500.50');
    expect(rupees('0')).toBeNull();
    expect(rupees('-5')).toBeNull();
    expect(inr('300000.00')).toBe('₹3,00,000');
    const line = { ...EMPTY_INSURANCE, premium: '8500', provider: 'Synthetic Life' };
    expect(insuranceProblem(line)).toBeNull();
    expect(insuranceProblem({ ...line, premium: '' })).toMatch(/premium/);
    expect(insuranceProblem({ ...line, provider: 'Policy 123456789012' })).toMatch(/no policy/);
    expect(insuranceBody(line)).toEqual({
      insuranceType: 'CREDIT_LIFE',
      premium: { amount: '8500.00', currency: 'INR' },
      provider: 'Synthetic Life',
    });
  });
});

describe('P4-04 cards', () => {
  beforeEach(() => setMe(['application.read', 'application.update']));
  const render = (node: React.ReactNode, seed?: (qc: QueryClient) => void) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    seed?.(qc);
    return renderToString(
      <QueryClientProvider client={qc}>
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it('TEST-VAR-WEB-004 the Loan type card summarises a balance transfer, and offers Change only while the file is editable', () => {
    const transfer = app({
      productVariant: 'BALANCE_TRANSFER',
      balanceTransfer: {
        existingLenderName: 'Synthetic Finance Ltd',
        outstandingPrincipal: { amount: '400000.00', currency: 'INR' },
        currentEmi: { amount: '12500.00', currency: 'INR' },
        monthsPaid: 18,
      },
    });
    const html = render(<ProductVariantCard app={transfer} />);
    expect(html).toContain('Balance transfer');
    expect(html).toContain('Moving ₹4,00,000 from Synthetic Finance Ltd · EMI ₹12,500 · 18 EMIs paid');
    expect(html).toContain('data-testid="applications.variant.edit"');
    expect(render(<ProductVariantCard app={{ ...transfer, status: 'SUBMITTED' }} />)).not.toContain(
      'data-testid="applications.variant.edit"',
    );
    expect(render(<ProductVariantCard app={app()} />)).toContain('Fresh loan');
  });

  it('TEST-VAR-WEB-005 the Insurance card lists lines with the total, and has no add form without application.update', () => {
    const lines = [
      {
        id: 'ins_1',
        applicationId: 'app_1',
        insuranceType: 'CREDIT_LIFE',
        commissionCategory: 'INS_CREDIT_LIFE',
        premium: { amount: '8500.00', currency: 'INR' },
        provider: 'Synthetic Life',
        createdAt: '2026-12-01T05:00:00.000Z',
      },
      {
        id: 'ins_2',
        applicationId: 'app_1',
        insuranceType: 'HEALTH',
        commissionCategory: 'INS_HEALTH',
        premium: { amount: '4200.00', currency: 'INR' },
        provider: 'Synthetic Health',
        createdAt: '2026-12-01T05:00:00.000Z',
      },
    ];
    const seed = (qc: QueryClient) =>
      qc.setQueryData(['/v1/applications/app_1/insurance-lines', 'lookup', {}], lines);
    const html = render(<InsuranceCard app={app()} />, seed);
    expect(html).toContain('Credit life');
    expect(html).toContain('Synthetic Health');
    expect(html).toContain('₹12,700');
    expect(html).toContain('data-testid="applications.insurance.add"');
    setMe(['application.read']);
    const readOnly = render(<InsuranceCard app={app()} />, seed);
    expect(readOnly).not.toContain('data-testid="applications.insurance.add"');
    expect(readOnly).not.toContain('data-testid="applications.insurance.remove.ins_1"');
  });

  it('TEST-VAR-WEB-006 the mandatory boxes carry a * : the insurance form asks for all three, a balance transfer for all four', () => {
    const stars = (html: string) =>
      (html.match(/aria-hidden="true" class="MuiFormLabel-asterisk/g) ?? []).length;
    // Cover, Premium and Insurer are all required before a line can be added.
    expect(
      stars(
        render(<InsuranceCard app={app()} />, (qc) =>
          qc.setQueryData(['/v1/applications/app_1/insurance-lines', 'lookup', {}], []),
        ),
      ),
    ).toBe(3);
    // Current lender, outstanding principal, current EMI and EMIs paid.
    const bt = render(
      <VariantFields
        value={{ ...EMPTY_VARIANT, productVariant: 'BALANCE_TRANSFER' }}
        onChange={() => undefined}
        customerId="cust_1"
      />,
    );
    expect(stars(bt)).toBe(4);
    // A fresh loan has nothing to fill in.
    expect(
      stars(render(<VariantFields value={EMPTY_VARIANT} onChange={() => undefined} customerId="cust_1" />)),
    ).toBe(0);
  });
});
