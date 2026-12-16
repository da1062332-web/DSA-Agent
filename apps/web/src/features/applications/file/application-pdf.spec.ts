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
    expect(doc.getPageCount()).toBe(1);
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
