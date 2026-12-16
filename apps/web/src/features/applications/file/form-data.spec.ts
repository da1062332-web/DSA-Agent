// TEST-PKG-FORM: what the application form says about each person and about the loan. Synthetic data only.
import type { CustomerAddressView, CustomerBankAccountView, CustomerIdentityView } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import type { ConsentResource } from '../../customers/types';
import {
  addressLine,
  constitutionLabel,
  employmentLabel,
  incomeText,
  mapAddress,
  mapBalanceTransfer,
  mapBank,
  mapConsent,
  mapIdentity,
  mapInsurance,
  sortAddresses,
  variantLabel,
} from './form-data';

const address = (over: Partial<CustomerAddressView> = {}): CustomerAddressView => ({
  id: 'adr_1',
  customerId: 'cus_1',
  addressType: 'CURRENT',
  line1: 'Flat 4B, Lotus Residency',
  line2: null,
  landmark: 'the metro',
  city: 'Pune',
  state: 'Maharashtra',
  pincode: '411045',
  ownership: 'RENTED',
  yearsAtAddress: 3,
  lockVersion: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

const consent = (over: Partial<ConsentResource> = {}): ConsentResource => ({
  id: 'con_1',
  tenantId: 't',
  subjectType: 'CUSTOMER',
  subjectId: 'cus_1',
  purpose: 'SHARE_WITH_LENDER',
  purposeTarget: 'lnd_1',
  noticeVersion: 'v1',
  channel: 'DOCUMENT',
  evidenceRef: null,
  capturedBy: 'usr_1',
  capturedAt: '2026-12-01T10:00:00.000Z',
  status: 'ACTIVE',
  withdrawnAt: null,
  withdrawnBy: null,
  withdrawalReason: null,
  expiresAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

describe('TEST-PKG-FORM the application form lines', () => {
  it('TEST-PKG-FORM-01 an address reads as one line with the parts that exist, and shows who holds it and for how long', () => {
    expect(addressLine(address())).toBe('Flat 4B, Lotus Residency, Near the metro, Pune, Maharashtra 411045');
    expect(addressLine(address({ landmark: null, line2: 'Baner' }))).toBe(
      'Flat 4B, Lotus Residency, Baner, Pune, Maharashtra 411045',
    );
    expect(mapAddress(address())).toEqual({
      type: 'Current',
      address: 'Flat 4B, Lotus Residency, Near the metro, Pune, Maharashtra 411045',
      ownership: 'Rented',
      years: '3 years',
    });
    expect(mapAddress(address({ ownership: null, yearsAtAddress: 1 }))).toMatchObject({
      ownership: '-',
      years: '1 year',
    });
    expect(mapAddress(address({ yearsAtAddress: null })).years).toBe('-');
  });

  it('TEST-PKG-FORM-02 addresses list the current one first, then the permanent, then the office', () => {
    const sorted = sortAddresses([
      address({ id: 'a', addressType: 'OFFICE' }),
      address({ id: 'b', addressType: 'PERMANENT' }),
      address({ id: 'c', addressType: 'CURRENT' }),
    ]);
    expect(sorted.map((a) => a.id)).toEqual(['c', 'b', 'a']);
  });

  it('TEST-PKG-FORM-03 the bank account keeps its number masked, and is null when nothing was recorded', () => {
    const view = (over: Partial<CustomerBankAccountView> = {}): CustomerBankAccountView => ({
      customerId: 'cus_1',
      accountHolderName: 'Asha Verma',
      bankName: 'Example Bank',
      accountNumberMasked: 'XXXXXX4321',
      hasAccountNumber: true,
      ifscCode: 'EXMP0001234',
      accountType: 'SAVINGS',
      isComplete: true,
      lockVersion: 1,
      updatedAt: null,
      ...over,
    });
    expect(mapBank(view())).toEqual({
      holder: 'Asha Verma',
      bank: 'Example Bank',
      accountNumber: 'XXXXXX4321',
      ifsc: 'EXMP0001234',
      accountType: 'Savings',
    });
    expect(
      mapBank(
        view({
          accountHolderName: null,
          bankName: null,
          accountNumberMasked: null,
          ifscCode: null,
          hasAccountNumber: false,
        }),
      ),
    ).toBeNull();
    expect(mapBank(null)).toBeNull();
    expect(mapBank(view({ accountNumberMasked: null }))?.accountNumber).toBe('Recorded, not shown');
  });

  it('TEST-PKG-FORM-04 identity shows the masked PAN and the year of birth, never a full PAN or a date of birth', () => {
    const view = (over: Partial<CustomerIdentityView> = {}): CustomerIdentityView => ({
      customerId: 'cus_1',
      panMasked: 'ABCDE****F',
      hasDateOfBirth: true,
      birthYear: 1988,
      possibleDuplicatePan: false,
      lockVersion: 1,
      updatedAt: null,
      ...over,
    });
    expect(mapIdentity(view())).toEqual({ pan: 'ABCDE****F', birthYear: '1988' });
    expect(mapIdentity(view({ birthYear: null }))).toEqual({ pan: 'ABCDE****F', birthYear: 'Recorded' });
    expect(mapIdentity(view({ panMasked: null, hasDateOfBirth: false, birthYear: null }))).toEqual({
      pan: 'Not recorded',
      birthYear: 'Not recorded',
    });
    expect(mapIdentity(null)).toEqual({ pan: 'Not recorded', birthYear: 'Not recorded' });
  });

  it('TEST-PKG-FORM-05 a consent reads as what was agreed to, who it names, whether it stands, when and how it was taken', () => {
    const names = new Map([['lnd_1', 'HDFC Bank']]);
    expect(mapConsent(consent(), names)).toEqual({
      consent: 'Share details with a banking partner (HDFC Bank)',
      status: 'Given',
      given: '1 Dec 2026',
      channel: 'Signed document',
    });
    expect(mapConsent(consent({ purpose: 'BUREAU_PULL', purposeTarget: 'CIBIL' }), names).consent).toBe(
      'Credit bureau report (CIBIL)',
    );
    expect(
      mapConsent(consent({ purpose: 'CONTACT', purposeTarget: null, status: 'WITHDRAWN' }), names),
    ).toMatchObject({
      consent: 'Contact about the application',
      status: 'Withdrawn',
    });
  });

  it('TEST-PKG-FORM-06 the transfer of an existing loan and the insurance read in rupees', () => {
    expect(
      mapBalanceTransfer({
        existingLenderName: 'Example Housing Finance',
        outstandingPrincipal: { amount: '2840000.00', currency: 'INR' },
        currentEmi: { amount: '31250.00', currency: 'INR' },
        monthsPaid: 42,
      }),
    ).toEqual({
      existingLender: 'Example Housing Finance',
      outstanding: '₹28,40,000',
      currentEmi: '₹31,250',
      monthsPaid: '42 months',
    });
    expect(mapBalanceTransfer(null)).toBeNull();
    expect(
      mapInsurance({
        id: 'ins_1',
        applicationId: 'app_1',
        insuranceType: 'CREDIT_LIFE',
        commissionCategory: 'INS_CREDIT_LIFE',
        premium: { amount: '18500.00', currency: 'INR' },
        provider: 'Example Life Insurance',
        createdAt: '2026-12-01T10:00:00.000Z',
      }),
    ).toEqual({ type: 'Credit life', provider: 'Example Life Insurance', premium: '₹18,500' });
  });

  it('TEST-PKG-FORM-07 income shows its source, and the labels fall back to readable words', () => {
    expect(incomeText({ amount: '140000.00' }, 'APPLICANT_STATED')).toBe(
      '₹1,40,000 (stated by the applicant)',
    );
    expect(incomeText({ amount: '132500.00' }, null)).toBe('₹1,32,500');
    expect(incomeText(null, 'APPLICANT_STATED')).toBe('');
    expect(employmentLabel('SELF_EMPLOYED_BUSINESS')).toBe('Self-employed business');
    expect(employmentLabel(null)).toBe('Not recorded');
    expect(constitutionLabel('PRIVATE_LIMITED')).toBe('Private limited company');
    expect(variantLabel('BALANCE_TRANSFER')).toBe('Balance transfer');
    expect(variantLabel(undefined)).toBe('');
  });
});
