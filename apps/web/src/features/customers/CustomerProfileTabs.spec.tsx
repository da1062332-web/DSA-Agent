// TEST-UI-CUST-P102 customer profile tabs (task P1-02). Rendered on the server with query data seeded, so no network is used.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { ApiError } from './api';
import {
  AddressesTab,
  BankAccountTab,
  IdentityTab,
  ProfileTab,
  saveErrorMessage,
} from './CustomerProfileTabs';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const ID = 'cust_ui_1';
const mockUseMe = vi.mocked(useMeModule.useMe);
const grant = (codes: string[]) =>
  mockUseMe.mockReturnValue({
    data: {
      id: 'usr_1',
      tenantId: 'ten_1',
      email: 'user@example.com',
      displayName: 'User',
      primaryBranchId: null,
      queueIds: [],
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
    },
  } as never);

function render(node: React.ReactNode, seed: (c: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed(client);
  return renderToString(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const identity = (over: object = {}) => ({
  identity: {
    customerId: ID,
    panMasked: 'ZZZPZ****Z',
    hasDateOfBirth: true,
    birthYear: 1990,
    possibleDuplicatePan: false,
    lockVersion: 1,
    updatedAt: '2026-11-27T00:00:00.000Z',
    ...over,
  },
  etag: '"1"',
});

describe('TEST-UI-CUST-P102 customer profile tabs', () => {
  it('TEST-UI-CUST-P102-01 identity shows only the masked PAN and the birth year, never a full date', () => {
    grant(['customer.read']);
    const html = render(<IdentityTab customerId={ID} readOnly />, (c) =>
      c.setQueryData(['customer-identity', ID], identity()),
    );
    expect(html).toContain('ZZZPZ****Z');
    expect(html).toContain('born 1990');
    expect(html).not.toContain('customer.identity.reveal-pan');
    expect(html).not.toContain('customer.identity.save');
  });

  it('TEST-UI-CUST-P102-02 the Reveal buttons appear only with customer.reveal_sensitive', () => {
    grant(['customer.read', 'customer.reveal_sensitive']);
    const html = render(<IdentityTab customerId={ID} readOnly={false} />, (c) =>
      c.setQueryData(['customer-identity', ID], identity()),
    );
    expect(html).toContain('customer.identity.reveal-pan');
    expect(html).toContain('customer.identity.reveal-dob');
    expect(html).toContain('customer.identity.save');
  });

  it('TEST-UI-CUST-P102-03 a duplicate PAN shows the review warning', () => {
    grant(['customer.read']);
    const html = render(<IdentityTab customerId={ID} readOnly />, (c) =>
      c.setQueryData(['customer-identity', ID], identity({ possibleDuplicatePan: true })),
    );
    expect(html).toContain('customer.identity.duplicate');
  });

  it('TEST-UI-CUST-P102-04 profile and addresses render their data; read-only hides the controls', () => {
    grant(['customer.read']);
    const profile = render(<ProfileTab customerId={ID} readOnly />, (c) =>
      c.setQueryData(['customer-profile', ID], {
        profile: {
          customerId: ID,
          constitution: null,
          employmentType: 'SALARIED',
          employerName: 'Synthetic Systems',
          businessName: null,
          vintageMonths: 24,
          gstin: null,
          udyamNumber: null,
          monthlyIncome: { amount: '60000.00', currency: 'INR' },
          monthlyObligations: null,
          lockVersion: 1,
          updatedAt: null,
        },
        etag: '"1"',
      }),
    );
    expect(profile).not.toContain('customer.profile.save');
    expect(profile).toContain('customer.profile.readonly-reason');
    const bankReadOnly = render(<BankAccountTab customerId={ID} readOnly />, (c) =>
      c.setQueryData(['customer-bank-account', ID], {
        bankAccount: {
          customerId: ID,
          accountHolderName: 'Synthetic Customer',
          bankName: 'HDFC Bank',
          accountNumberMasked: '********1234',
          hasAccountNumber: true,
          ifscCode: 'HDFC0001234',
          accountType: 'SAVINGS',
          isComplete: true,
          lockVersion: 1,
          updatedAt: '2026-12-14T00:00:00.000Z',
        },
        etag: '"1"',
      }),
    );
    expect(bankReadOnly).toContain('********1234');
    expect(bankReadOnly).not.toContain('customer.bank.save');
    expect(bankReadOnly).toContain('customer.bank.readonly-reason');
    const bankMissing = render(<BankAccountTab customerId={ID} readOnly={false} />, (c) =>
      c.setQueryData(['customer-bank-account', ID], {
        bankAccount: {
          customerId: ID,
          accountHolderName: null,
          bankName: null,
          accountNumberMasked: null,
          hasAccountNumber: false,
          ifscCode: null,
          accountType: null,
          isComplete: false,
          lockVersion: 0,
          updatedAt: null,
        },
        etag: '"0"',
      }),
    );
    expect(bankMissing).toContain('customer.bank-account.required-notice');
    expect(bankMissing).toContain('customer.bank.save');
    const addresses = render(<AddressesTab customerId={ID} readOnly />, (c) =>
      c.setQueryData(
        ['customer-addresses', ID],
        [
          {
            id: 'cad_1',
            customerId: ID,
            addressType: 'CURRENT',
            line1: 'Flat 4, Shanti Nagar',
            line2: null,
            landmark: null,
            city: 'Pune',
            state: 'Maharashtra',
            pincode: '411001',
            ownership: 'RENTED',
            yearsAtAddress: 3,
            lockVersion: 0,
            createdAt: '2026-11-27T00:00:00.000Z',
            updatedAt: '2026-11-27T00:00:00.000Z',
          },
        ],
      ),
    );
    expect(addresses).toContain('Flat 4, Shanti Nagar');
    expect(addresses).toContain('411001');
    expect(addresses).not.toContain('customer.address.add');
  });

  it('TEST-UI-CUST-P102-05 a 409 conflict reloads the latest data and says so; other errors do not reload', () => {
    const reload = vi.fn();
    const conflict = new ApiError('VERSION_CONFLICT', 'stale', 409);
    expect(saveErrorMessage(conflict, 'address', reload)).toContain('Someone else changed this address');
    expect(reload).toHaveBeenCalledTimes(1);
    const other = new ApiError('VALIDATION_ERROR', 'pincode: must be a six-digit pincode', 422);
    expect(saveErrorMessage(other, 'address', reload)).toBe('pincode: must be a six-digit pincode');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('TC-WF3-006 an editor with no addresses sees Add address and no read-only reason', () => {
    grant(['customer.read', 'customer.update']);
    const html = render(<AddressesTab customerId={ID} readOnly={false} />, (c) =>
      c.setQueryData(['customer-addresses', ID], []),
    );
    expect(html).toContain('No addresses yet.');
    expect(html).toContain('customer.address.add');
    expect(html).not.toContain('customer.address.readonly-reason');
  });

  it('TC-WF3-006 a read-only viewer with no addresses is told why there is no Add address button', () => {
    grant(['customer.read']);
    const html = render(<AddressesTab customerId={ID} readOnly />, (c) =>
      c.setQueryData(['customer-addresses', ID], []),
    );
    expect(html).toContain('No addresses yet.');
    expect(html).not.toContain('customer.address.add');
    expect(html).toContain('customer.address.readonly-reason');
  });

  it('TC-WF3-004 an editor sees the income and EMI fields with Save, and no read-only reason', () => {
    grant(['customer.read', 'customer.update']);
    const html = render(<ProfileTab customerId={ID} readOnly={false} />, (c) =>
      c.setQueryData(['customer-profile', ID], {
        profile: {
          customerId: ID,
          constitution: null,
          employmentType: 'SALARIED',
          employerName: 'Synthetic Systems',
          businessName: null,
          vintageMonths: 24,
          gstin: null,
          udyamNumber: null,
          monthlyIncome: null,
          monthlyObligations: null,
          lockVersion: 0,
          updatedAt: null,
        },
        etag: '"0"',
      }),
    );
    expect(html).toContain('customer.profile.monthlyIncome');
    expect(html).toContain('customer.profile.monthlyObligations');
    expect(html).toContain('customer.profile.save');
    expect(html).not.toContain('customer.profile.readonly-reason');
  });

  const profileOf = (employmentType: string | null, over: object = {}) => ({
    profile: {
      customerId: ID,
      constitution: null,
      employmentType,
      employerName: null,
      businessName: null,
      vintageMonths: null,
      gstin: null,
      udyamNumber: null,
      monthlyIncome: null,
      monthlyObligations: null,
      lockVersion: 0,
      updatedAt: null,
      ...over,
    },
    etag: '"0"',
  });
  const renderProfile = (employmentType: string | null) => {
    grant(['customer.read', 'customer.update']);
    return render(<ProfileTab customerId={ID} readOnly={false} />, (c) =>
      c.setQueryData(['customer-profile', ID], profileOf(employmentType)),
    );
  };

  it('TEST-UI-CUST-EMP-01 a salaried customer is asked for the company and months in the job, and not for business name, GSTIN or Udyam', () => {
    const html = renderProfile('SALARIED');
    expect(html).toContain('customer.profile.employerName');
    expect(html).toContain('Company name (employer)');
    expect(html).toContain('Months with this employer');
    expect(html).toContain('Monthly salary, take-home');
    expect(html).not.toContain('customer.profile.businessName');
    expect(html).not.toContain('customer.profile.gstin');
    expect(html).not.toContain('customer.profile.udyamNumber');
    expect(html).toContain('customer.profile.monthlyObligations');
    expect(html).not.toContain('customer.profile.employment-hint');
  });

  it('TEST-UI-CUST-EMP-02 a self-employed business owner is asked for business name, GSTIN and Udyam, and not for an employer', () => {
    const html = renderProfile('SELF_EMPLOYED_BUSINESS');
    for (const id of ['businessName', 'vintageMonths', 'gstin', 'udyamNumber'])
      expect(html, id).toContain(`customer.profile.${id}`);
    expect(html).not.toContain('customer.profile.employerName');
    expect(html).toContain('Months in this business');
  });

  it('TEST-UI-CUST-EMP-03 retired and student customers are asked for income and EMIs only', () => {
    for (const type of ['RETIRED', 'STUDENT']) {
      const html = renderProfile(type);
      for (const id of ['employerName', 'businessName', 'vintageMonths', 'gstin', 'udyamNumber'])
        expect(html, `${type} ${id}`).not.toContain(`customer.profile.${id}`);
      expect(html).toContain('customer.profile.monthlyIncome');
      expect(html).toContain('customer.profile.monthlyObligations');
    }
  });

  it('TEST-UI-CUST-EMP-04 with no employment type chosen the form says to choose one instead of showing every job and business field', () => {
    const html = renderProfile(null);
    expect(html).toContain('customer.profile.employment-hint');
    expect(html).not.toContain('customer.profile.employerName');
    expect(html).not.toContain('customer.profile.gstin');
    expect(html).toContain('customer.profile.employmentType');
  });
});
