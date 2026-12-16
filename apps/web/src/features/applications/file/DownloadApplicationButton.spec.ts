import { describe, expect, it } from 'vitest';
import type { Application } from '../ApplicationsPage';
import { buildApplicationHtml, type ApplicationSummarySnapshot } from './DownloadApplicationButton';

function makeSnapshot(overrides: Partial<ApplicationSummarySnapshot> = {}): ApplicationSummarySnapshot {
  const app: Application = {
    id: '12345678-1234-1234-1234-1234567890ab',
    customerId: 'cust-1',
    branchId: 'branch-1',
    productCategory: 'HOME_LOAN',
    productVersionId: 'pv-1',
    requestedAmount: '2500000',
    currency: 'INR',
    tenureMonths: 240,
    purposeCode: 'HOME_PURCHASE',
    applicantType: 'SALARIED',
    status: 'DISBURSED',
    onHold: false,
    holdReason: null,
    holdUntil: null,
    reworkReason: null,
    salesOwnerId: 'user-1',
    opsOwnerId: null,
    opsQueueId: null,
    version: 3,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-12T10:00:00Z',
  };

  return {
    app,
    productLabel: 'Normal Home Loan (v1)',
    branchName: 'Pune Main',
    variant: '',
    salesOwner: '',
    declaredIncome: '',
    verifiedIncome: '',
    balanceTransfer: null,
    topUpOf: '',
    insurance: [],
    parties: [
      {
        name: 'Aarav Sharma',
        role: 'Primary applicant',
        partyType: 'Individual',
        relationship: '',
        employment: 'Salaried',
        workplace: 'Acme Tech',
        vintage: '48 months',
        monthlyIncome: '₹1,20,000',
        monthlyObligations: '₹15,000',
        constitution: '',
        pan: 'Not recorded',
        birthYear: 'Not recorded',
        mobile: 'Not recorded',
        email: 'Not recorded',
        gstin: '',
        udyam: '',
        addresses: [],
        bank: null,
        consents: [],
      },
    ],
    collateral: [
      {
        type: 'Residential flat',
        address: 'Baner, Pune 411045',
        ownership: 'Borrower owns it',
        value: '₹45,00,000',
        occupancy: '',
        appraised: '',
      },
    ],
    checklist: [
      { document: 'PAN card', mandatory: true, status: 'Verified' },
      { document: 'Salary slips', mandatory: false, status: 'Uploaded' },
    ],
    lenderCases: [
      {
        attemptNo: 1,
        lenderName: 'HDFC',
        status: 'REJECTED',
        channel: 'PORTAL',
        reference: 'HDFC-01',
        submittedAt: '10/12/2026',
      },
      {
        attemptNo: 2,
        lenderName: 'SBI',
        status: 'DISBURSED',
        channel: 'PORTAL',
        reference: 'SBI-001',
        submittedAt: '12/12/2026',
      },
    ],
    history: [{ transition: 'Submitted → Disbursed', when: '12/12/2026', reason: 'Payout completed' }],
    generatedAt: '12/12/2026, 4:30:00 PM',
    ...overrides,
  };
}

describe('buildApplicationHtml', () => {
  it('renders a complete, printable HTML summary for a completed application', () => {
    const html = buildApplicationHtml(makeSnapshot());
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('APP-567890AB');
    expect(html).toContain('Normal Home Loan (v1)');
    expect(html).toContain('Pune Main');
    expect(html).toContain('Aarav Sharma');
    expect(html).toContain('Baner, Pune 411045');
    expect(html).toContain('PAN card');
    expect(html).toContain('SBI');
    expect(html).toContain('HDFC');
    expect(html).toContain('SBI-001');
    expect(html).toContain('Submitted → Disbursed');
  });

  it('escapes HTML characters in user-supplied fields', () => {
    const html = buildApplicationHtml(
      makeSnapshot({
        branchName: '<script>alert(1)</script>',
        parties: [
          {
            name: 'Riya & Co <"Test">',
            role: 'Co-applicant',
            partyType: 'Individual',
            relationship: 'Spouse',
            employment: 'Self-employed',
            workplace: 'A & B',
            vintage: '24 months',
            monthlyIncome: '₹80,000',
            monthlyObligations: '₹0',
            constitution: '',
            pan: 'Not recorded',
            birthYear: 'Not recorded',
            mobile: 'Not recorded',
            email: 'Not recorded',
            gstin: '',
            udyam: '',
            addresses: [],
            bank: null,
            consents: [],
          },
        ],
      }),
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Riya &amp; Co &lt;&quot;Test&quot;&gt;');
  });
});
