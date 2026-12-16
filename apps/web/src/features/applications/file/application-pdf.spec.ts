// TEST-PKG-PDF: the application PDF that heads a banking partner package. Synthetic data only.
import { unzlibSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildApplicationPdf, pdfSafe } from './application-pdf';
import type { ApplicationSummarySnapshot } from './DownloadApplicationButton';

const snapshot = (over: Partial<ApplicationSummarySnapshot> = {}): ApplicationSummarySnapshot => ({
  app: {
    id: 'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
    customerId: 'cust_1',
    branchId: 'br_1',
    productCategory: 'PL',
    productVersionId: null,
    requestedAmount: '400000',
    currency: 'INR',
    tenureMonths: 36,
    purposeCode: 'HOME_RENOVATION',
    applicantType: 'SALARIED',
    status: 'SUBMITTED',
    onHold: false,
    holdReason: null,
    holdUntil: null,
    reworkReason: null,
    salesOwnerId: 'usr_1',
    opsOwnerId: null,
    opsQueueId: null,
    version: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  },
  productLabel: 'Salaried personal loan · v1',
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
      name: 'Asha Verma',
      role: 'Primary applicant',
      partyType: 'Individual',
      relationship: '',
      employment: 'Salaried',
      workplace: 'Example Works Pvt Ltd',
      vintage: '4 y 2 m',
      monthlyIncome: '₹85,000.00',
      monthlyObligations: '₹12,000.00',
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
  collateral: [],
  checklist: [{ document: 'PAN card', mandatory: true, status: 'Verified' }],
  lenderCases: [
    {
      attemptNo: 1,
      lenderName: 'HDFC Bank',
      status: 'Submitted',
      channel: 'PHYSICAL',
      reference: 'HDFC-APP-9901',
      submittedAt: '15 Dec 2026',
    },
  ],
  history: [{ transition: 'Draft → Submitted', when: '15 Dec 2026, 5:08 pm', reason: '—' }],
  generatedAt: '15 Dec 2026, 5:30 pm',
  ...over,
});

/** The text a PDF draws: standard-font strings are hex in the page content, which pdf-lib deflates. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const out: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string;
    try {
      content = Buffer.from(unzlibSync(Buffer.from(m[1] ?? '', 'latin1'))).toString('latin1');
    } catch {
      continue;
    }
    for (const h of content.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
      out.push(Buffer.from(h[1] ?? '', 'hex').toString('latin1'));
    }
  }
  return out.join('\n');
}

describe('TEST-PKG-PDF the application PDF', () => {
  it('TEST-PKG-PDF-01 is a real PDF that says what the file says, with the rupee sign as Rs.', async () => {
    const bytes = await buildApplicationPdf(snapshot(), { attemptNo: 1 });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    const text = pdfText(bytes);
    expect(text).toContain('APP-QPAKV7RK');
    expect(text).toContain('Asha Verma');
    expect(text).toContain('Example Works');
    expect(text).toContain('Rs. 85,000.00');
    expect(text).not.toContain('₹');
    expect(text).toContain('PAN card');
    expect(text).toContain('Draft -> Submitted');
  });

  it('TEST-PKG-PDF-02 heads the document with the attempt it is for: the banking partner, the channel and the reference', async () => {
    const text = pdfText(await buildApplicationPdf(snapshot(), { attemptNo: 1 }));
    expect(text).toContain('SENT TO');
    expect(text).toContain('HDFC Bank');
    expect(text).toContain('Physical branch docket');
    expect(text).toContain('HDFC-APP-9901');
    expect(pdfText(await buildApplicationPdf(snapshot()))).not.toContain('SENT TO');
    expect(pdfText(await buildApplicationPdf(snapshot(), { attemptNo: 9 }))).not.toContain('SENT TO');
  });

  it('TEST-PKG-PDF-03 a long history runs onto more pages, and each page says its number', async () => {
    const history = Array.from({ length: 120 }, (_, i) => ({
      transition: `Step ${i} → Step ${i + 1}`,
      when: '15 Dec 2026, 5:08 pm',
      reason: 'Moved on after review of the file by the operations team',
    }));
    const bytes = await buildApplicationPdf(snapshot({ history }), { attemptNo: 1 });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(2);
    const text = pdfText(bytes);
    expect(text).toContain(`Page 1 of ${doc.getPageCount()}`);
    expect(text).toContain(`Page ${doc.getPageCount()} of ${doc.getPageCount()}`);
    expect(text).toContain('Step 119 -> Step 120');
  });

  it('TEST-PKG-PDF-04 text the font cannot draw becomes ? and never breaks the file', async () => {
    const odd = snapshot({
      parties: [{ ...snapshot().parties[0]!, name: 'आशा Verma', workplace: 'A'.repeat(300) }],
    });
    const bytes = await buildApplicationPdf(odd, { attemptNo: 1 });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1);
    const text = pdfText(bytes);
    expect(text).toContain('???');
    expect(text).not.toContain('आ');
  });

  it('TEST-PKG-PDF-05 pdfSafe maps the rupee sign and arrows and keeps only what the font has', () => {
    const latin = new Set([...Array(95).keys()].map((i) => i + 32));
    expect(pdfSafe('₹4,000.00 → done\nnext', latin)).toBe('Rs. 4,000.00 -> done next');
    expect(pdfSafe('Zoë', latin)).toBe('Zo?');
  });
});

/** A file with three people, a property, a transfer of an existing loan and insurance: everything the form can carry. */
const fullForm = (): ApplicationSummarySnapshot => {
  const person = (over: Partial<ApplicationSummarySnapshot['parties'][number]>) => ({
    ...snapshot().parties[0]!,
    constitution: '',
    pan: 'ABCDE****F',
    birthYear: '1988',
    mobile: '98******10',
    email: 'as***@example.com',
    gstin: '',
    udyam: '',
    addresses: [
      {
        type: 'Current',
        address: 'Flat 4B, Lotus Residency, Baner, Pune, Maharashtra 411045',
        ownership: 'Rented',
        years: '3 years',
      },
    ],
    bank: {
      holder: 'Asha Verma',
      bank: 'Example Bank',
      accountNumber: 'XXXXXX4321',
      ifsc: 'EXMP0001234',
      accountType: 'Savings',
    },
    consents: [
      { consent: 'Process the loan application', status: 'Given', given: '1 Dec 2026', channel: 'In person' },
    ],
    ...over,
  });
  return snapshot({
    variant: 'Balance transfer',
    salesOwner: 'Rohan Desai',
    declaredIncome: '₹1,40,000 (stated by the applicant)',
    verifiedIncome: '₹1,32,500',
    balanceTransfer: {
      existingLender: 'Example Housing Finance',
      outstanding: '₹28,40,000',
      currentEmi: '₹31,250',
      monthsPaid: '42 months',
    },
    insurance: [{ type: 'Credit life', provider: 'Example Life Insurance', premium: '₹18,500' }],
    parties: [
      person({
        employment: 'Self-employed business',
        constitution: 'Proprietorship',
        gstin: '27ABCDE1234F1Z5',
      }),
      person({ name: 'Rakesh Verma', role: 'Co-applicant', relationship: 'Spouse', birthYear: '1985' }),
      person({
        name: 'Verma Traders Pvt Ltd',
        role: 'Guarantor',
        partyType: 'Company or firm',
        birthYear: 'Not recorded',
        addresses: [],
        bank: null,
      }),
    ],
    collateral: [
      {
        type: 'Residential flat',
        address: 'Flat 9, Sunrise Heights, Wakad, Pune, Maharashtra 411057',
        ownership: 'Freehold',
        value: '₹90,00,000',
        occupancy: 'Self-occupied',
        appraised: '5 Dec 2026',
      },
    ],
  });
};

describe('TEST-PKG-PDF the application PDF as a bank form', () => {
  it('TEST-PKG-PDF-06 has a section for every person, then the property, the consents and a declaration signed by each', async () => {
    const text = pdfText(await buildApplicationPdf(fullForm(), { attemptNo: 1 }));
    for (const part of [
      'LOAN REQUIREMENT',
      'PRIMARY APPLICANT',
      'CO-APPLICANT',
      'GUARANTOR',
      'PERSONAL DETAILS',
      'ADDRESSES',
      'EMPLOYMENT AND INCOME',
      'BANK ACCOUNT',
      'PROPERTY PLEDGED',
      'DOCUMENTS CHECKLIST',
      'CONSENTS RECORDED',
      'DECLARATION',
    ]) {
      expect(text, part).toContain(part);
    }
    // One signature line for each of the three people, each named with their role.
    expect(text.split('Signature').length - 1).toBe(3);
    expect(text).toContain('Primary applicant: Asha Verma');
    expect(text).toContain('Co-applicant: Rakesh Verma');
    expect(text).toContain('Guarantor: Verma Traders Pvt Ltd');
  });

  it('TEST-PKG-PDF-07 shows what the file holds for each person: contact, addresses, work, income, bank account, consents', async () => {
    const text = pdfText(await buildApplicationPdf(fullForm(), { attemptNo: 1 }));
    expect(text).toContain('98******10');
    expect(text).toContain('as***@example.com');
    expect(text).toContain('Flat 4B, Lotus Residency, Baner, Pune, Maharashtra 411045');
    expect(text).toContain('Self-employed business');
    expect(text).toContain('Proprietorship');
    expect(text).toContain('27ABCDE1234F1Z5');
    expect(text).toContain('Rs. 85,000.00');
    expect(text).toContain('Example Bank');
    expect(text).toContain('EXMP0001234');
    expect(text).toContain('Process the loan application');
    expect(text).toContain('Spouse');
    expect(text).toContain('Rohan Desai');
    expect(text).toContain('Rs. 1,40,000 (stated by the'); // the figure and its source, wrapped in its cell
    expect(text).toContain('Self-occupied');
  });

  it('TEST-PKG-PDF-08 keeps identity masked: the PAN and account number as masked, the year of birth only, no full numbers anywhere', async () => {
    const text = pdfText(await buildApplicationPdf(fullForm(), { attemptNo: 1 }));
    expect(text).toContain('ABCDE****F');
    expect(text).toContain('XXXXXX4321');
    expect(text).toContain('1988');
    expect(text).not.toMatch(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/); // a full PAN
    expect(text).not.toMatch(/\b[6-9][0-9]{9}\b/); // a full mobile number
    expect(text).not.toMatch(/\b[0-9]{9,18}\b/); // a full account number
  });

  it('TEST-PKG-PDF-09 shows the existing loan, the top-up and the insurance only when the file has them', async () => {
    const full = pdfText(await buildApplicationPdf(fullForm(), { attemptNo: 1 }));
    expect(full).toContain('EXISTING LOAN TO BE TAKEN OVER');
    expect(full).toContain('Example Housing Finance');
    expect(full).toContain('INSURANCE TAKEN WITH THE LOAN');
    expect(full).toContain('Example Life Insurance');
    expect(full).not.toContain('TOP-UP');
    const plain = pdfText(await buildApplicationPdf(snapshot(), { attemptNo: 1 }));
    expect(plain).not.toContain('EXISTING LOAN TO BE TAKEN OVER');
    expect(plain).not.toContain('INSURANCE TAKEN WITH THE LOAN');
    const topUp = pdfText(await buildApplicationPdf(snapshot({ topUpOf: 'APP-AAAA1111' }), { attemptNo: 1 }));
    expect(topUp).toContain('TOP-UP');
    expect(topUp).toContain('APP-AAAA1111');
  });

  it('TEST-PKG-PDF-10 a company or firm gets business details and no year of birth; a person with nothing recorded gets blanks, not errors', async () => {
    const text = pdfText(await buildApplicationPdf(fullForm(), { attemptNo: 1 }));
    expect(text).toContain('BUSINESS DETAILS');
    expect(text).toContain('NAME OF COMPANY OR FIRM');
    // Two individuals show a year of birth; the company does not.
    expect(text.split('YEAR OF BIRTH').length - 1).toBe(2);
    const bare = pdfText(await buildApplicationPdf(snapshot(), { attemptNo: 1 }));
    expect(bare).toContain('No address recorded.');
    expect(bare).toContain('No bank account recorded.');
    expect(bare).toContain('No consent recorded.');
    expect(bare).toContain('Not recorded');
  });

  it('TEST-PKG-PDF-11 with the identity details read for the form it prints PAN, date of birth, mobile and email in full, under plain labels', async () => {
    const form = fullForm();
    form.parties[0] = {
      ...form.parties[0]!,
      identityShown: true,
      pan: 'ZZZPZ9999Z',
      dateOfBirth: '14 Mar 1988',
      mobile: '9876543210',
      email: 'asha.synthetic@example.com',
    };
    const text = pdfText(await buildApplicationPdf(form, { attemptNo: 1 }));
    expect(text).toContain('ZZZPZ9999Z');
    expect(text).toContain('14 Mar 1988');
    expect(text).toContain('9876543210');
    expect(text).toContain('asha.synthetic@example.com');
    // The first person's labels no longer say masked; the other two still do.
    expect(text.split('PAN (MASKED)').length - 1).toBe(2);
    expect(text.split('DATE OF BIRTH').length - 1).toBe(1);
    expect(text.split('YEAR OF BIRTH').length - 1).toBe(1);
    expect(text.split('MOBILE (MASKED)').length - 1).toBe(2);
  });

  it('TEST-PKG-PDF-12 a person left masked shows the note saying why, under their details', async () => {
    const form = fullForm();
    form.parties[1] = {
      ...form.parties[1]!,
      identityNote:
        'Identity details are shown masked: this person has not agreed to share them with this banking partner.',
    };
    const text = pdfText(await buildApplicationPdf(form, { attemptNo: 1 }));
    expect(text).toContain('Identity details are shown masked');
    expect(text).toContain('banking partner.');
    expect(pdfText(await buildApplicationPdf(fullForm(), { attemptNo: 1 }))).not.toContain('shown masked');
  });
});
