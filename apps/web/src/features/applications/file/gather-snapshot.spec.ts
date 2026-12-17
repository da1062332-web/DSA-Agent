// TEST-PKG-GATHER: what the application form is built from. The API is mocked; synthetic data only.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientModule from '../../../api/client';
import type { Application } from '../ApplicationsPage';
import { gatherSnapshot } from './DownloadApplicationButton';

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof clientModule>('../../../api/client');
  return { ...actual, apiFetch: vi.fn() };
});

const apiFetch = vi.mocked(clientModule.apiFetch);

const APP = 'app_01M9WH1AYKQPMYEJEJQPAKV7RK';
const app = {
  id: APP,
  customerId: 'cus_1',
  branchId: 'br_1',
  productCategory: 'LAP',
  productVersionId: null,
  requestedAmount: '4500000',
  currency: 'INR',
  tenureMonths: 120,
  purposeCode: 'BUSINESS_EXPANSION',
  applicantType: 'SELF_EMPLOYED_BUSINESS',
  status: 'SUBMITTED',
  salesOwnerId: 'usr_1',
  productVariant: 'BALANCE_TRANSFER',
  topUpOfApplicationId: null,
  balanceTransfer: {
    existingLenderName: 'Example Housing Finance',
    outstandingPrincipal: { amount: '2840000.00', currency: 'INR' },
    currentEmi: { amount: '31250.00', currency: 'INR' },
    monthsPaid: 42,
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
} as unknown as Application;

const party = (id: string, role: string, customerId: string) => ({
  id,
  customerId,
  role,
  partyType: 'INDIVIDUAL',
  relationshipToPrimary: role === 'CO_APPLICANT' ? 'SPOUSE' : null,
  removedAt: null,
});

const routes: Record<string, unknown> = {
  [`/v1/applications/${APP}/parties`]: {
    data: [party('p1', 'PRIMARY', 'cus_1'), party('p2', 'CO_APPLICANT', 'cus_2')],
  },
  [`/v1/applications/${APP}/collateral`]: { data: [] },
  [`/v1/applications/${APP}/checklist`]: { data: [] },
  [`/v1/applications/${APP}/lender-cases`]: { data: [] },
  [`/v1/applications/${APP}/status-history`]: { data: [] },
  '/v1/branches': { data: [{ id: 'br_1', name: 'Pune Main' }] },
  '/v1/lenders': { data: [{ id: 'lnd_1', name: 'HDFC Bank' }] },
  [`/v1/applications/${APP}/eligibility-inputs`]: {
    declaredMonthlyIncome: { amount: '140000.00', currency: 'INR' },
    declaredIncomeSource: 'APPLICANT_STATED',
    verifiedMonthlyIncome: { amount: '132500.00', currency: 'INR', checklistItemId: 'chk_1' },
  },
  [`/v1/applications/${APP}/insurance-lines`]: {
    data: [
      {
        id: 'ins_1',
        insuranceType: 'CREDIT_LIFE',
        provider: 'Example Life Insurance',
        premium: { amount: '18500.00', currency: 'INR' },
      },
    ],
  },
  '/v1/users/usr_1': { displayName: 'Rohan Desai' },
  // The primary applicant has everything on file.
  '/v1/customers/cus_1': {
    fullName: 'Asha Verma',
    primaryMobileMasked: '98******10',
    primaryEmailMasked: 'as***@example.com',
  },
  '/v1/customers/cus_1/profile': {
    employmentType: 'SELF_EMPLOYED_BUSINESS',
    constitution: 'PROPRIETORSHIP',
    businessName: 'Verma Traders',
    vintageMonths: 50,
    gstin: '27ABCDE1234F1Z5',
    udyamNumber: null,
    monthlyIncome: { amount: '85000.00', currency: 'INR' },
    monthlyObligations: { amount: '12000.00', currency: 'INR' },
  },
  '/v1/customers/cus_1/identity': { panMasked: 'ABCDE****F', hasDateOfBirth: true, birthYear: 1988 },
  '/v1/customers/cus_1/addresses': {
    data: [
      {
        addressType: 'PERMANENT',
        line1: '12 Station Road',
        line2: null,
        landmark: null,
        city: 'Nagpur',
        state: 'Maharashtra',
        pincode: '440001',
        ownership: 'FAMILY_OWNED',
        yearsAtAddress: 30,
      },
      {
        addressType: 'CURRENT',
        line1: 'Flat 4B',
        line2: null,
        landmark: null,
        city: 'Pune',
        state: 'Maharashtra',
        pincode: '411045',
        ownership: 'RENTED',
        yearsAtAddress: 3,
      },
    ],
  },
  '/v1/customers/cus_1/bank-account': {
    accountHolderName: 'Asha Verma',
    bankName: 'Example Bank',
    accountNumberMasked: 'XXXXXX4321',
    hasAccountNumber: true,
    ifscCode: 'EXMP0001234',
    accountType: 'SAVINGS',
  },
  '/v1/customers/cus_1/consents': {
    data: [
      {
        purpose: 'SHARE_WITH_LENDER',
        purposeTarget: 'lnd_1',
        status: 'ACTIVE',
        channel: 'DOCUMENT',
        capturedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
  },
  // The co-applicant has only a name on file: every other read fails, as it does for a user who may not read them.
  '/v1/customers/cus_2': { fullName: 'Rakesh Verma' },
};

const paths = () => apiFetch.mock.calls.map((c) => String(c[0]));

describe('TEST-PKG-GATHER gatherSnapshot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiFetch.mockImplementation(async (path: string) => {
      const key = path.split('?')[0]!;
      if (key in routes) return routes[key];
      throw new Error(`404 ${path}`);
    });
  });

  it('TEST-PKG-GATHER-01 collects each person: identity and contact as masked, addresses current first, work, bank account, consents', async () => {
    const snap = await gatherSnapshot(app);
    const asha = snap.parties[0]!;
    expect(asha).toMatchObject({
      name: 'Asha Verma',
      role: 'Primary applicant',
      pan: 'ABCDE****F',
      birthYear: '1988',
      mobile: '98******10',
      email: 'as***@example.com',
      employment: 'Self-employed business',
      workplace: 'Verma Traders',
      constitution: 'Proprietorship',
      gstin: '27ABCDE1234F1Z5',
      monthlyIncome: '₹85,000',
    });
    expect(asha.addresses.map((a) => a.type)).toEqual(['Current', 'Permanent']);
    expect(asha.bank).toMatchObject({
      bank: 'Example Bank',
      accountNumber: 'XXXXXX4321',
      accountType: 'Savings',
    });
    expect(asha.consents).toEqual([
      {
        consent: 'Share details with a banking partner (HDFC Bank)',
        status: 'Given',
        given: '1 Dec 2026',
        channel: 'Signed document',
      },
    ]);
  });

  it('TEST-PKG-GATHER-02 collects the loan: the way it was asked for, the income, the existing loan, the insurance, who sourced it', async () => {
    const snap = await gatherSnapshot(app);
    expect(snap).toMatchObject({
      variant: 'Balance transfer',
      salesOwner: 'Rohan Desai',
      declaredIncome: '₹1,40,000 (stated by the applicant)',
      verifiedIncome: '₹1,32,500',
      topUpOf: '',
      branchName: 'Pune Main',
    });
    expect(snap.balanceTransfer).toMatchObject({
      existingLender: 'Example Housing Finance',
      monthsPaid: '42 months',
    });
    expect(snap.insurance).toEqual([
      { type: 'Credit life', provider: 'Example Life Insurance', premium: '₹18,500' },
    ]);
  });

  it('TEST-PKG-GATHER-03 a person with only a name on file, or reads that fail, gets blanks and the rest of the form still builds', async () => {
    const snap = await gatherSnapshot(app);
    expect(snap.parties[1]).toMatchObject({
      name: 'Rakesh Verma',
      role: 'Co-applicant',
      relationship: 'Spouse',
      pan: 'Not recorded',
      birthYear: 'Not recorded',
      mobile: 'Not recorded',
      email: 'Not recorded',
      employment: 'Not recorded',
      addresses: [],
      bank: null,
      consents: [],
    });
    apiFetch.mockImplementation(async (path: string) => {
      if (String(path).startsWith('/v1/users/') || String(path).includes('eligibility-inputs')) {
        throw new Error('403');
      }
      return routes[String(path).split('?')[0]!] ?? { data: [] };
    });
    const without = await gatherSnapshot(app);
    expect(without).toMatchObject({ salesOwner: '', declaredIncome: '', verifiedIncome: '' });
  });

  it('TEST-PKG-GATHER-04 never asks for a full PAN, date of birth or phone number: the reveal flows are not called', async () => {
    await gatherSnapshot(app);
    expect(paths().filter((p) => /reveal/.test(p))).toEqual([]);
    expect(paths()).toContain('/v1/customers/cus_1/identity');
    expect(paths()).toContain('/v1/customers/cus_1/bank-account');
  });
});
