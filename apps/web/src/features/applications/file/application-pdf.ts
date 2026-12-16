// The loan application as a PDF, for the package that goes to a banking partner (owner: Bhushan; 2026-12-15, laid out as a bank's form
// 2026-12-16). A banking partner's portal takes PDFs and images, an email attachment should not be an HTML page, and the branch docket is
// printed: so the application goes out as a PDF, built here from the same snapshot as the printable HTML page (DownloadApplicationButton).
// It reads like a bank's own form: the loan asked for, then a section for every applicant, co-applicant and guarantor (identity, contact,
// addresses, work and income, bank account), the property, the document checklist, the consents recorded, and a declaration with a
// signature block for each person. What the API holds masked stays masked: PAN, mobile, email and account number are shown as the API
// returns them, a date of birth as the year only, and no Aadhaar is held at all. The identity documents travel as the files themselves.
// pdf-lib is loaded only when a package is made, so the rest of the app does not carry it. The PDF's standard fonts hold Latin text
// only: the rupee sign is written "Rs." and a character the font does not have becomes "?", never a broken file.
import {
  applicationNumber,
  fileDate,
  formatInr,
  humanize,
  PRODUCT_LABELS,
  APPLICANT_TYPE_LABELS,
} from '../loan-file';
import { STATUS_LABELS } from '../rules';
import type { ApplicationSummarySnapshot } from './DownloadApplicationButton';

/** Which banking partner attempt this package is for; its row heads the document. */
export interface PackageCover {
  attemptNo: number;
}

const CHANNEL_LABELS: Record<string, string> = {
  PORTAL: "Banking partner's portal",
  EMAIL: 'Email',
  API: 'Direct banking partner API',
  PHYSICAL: 'Physical branch docket',
};

/** The text as the PDF's font can draw it: no line breaks, the rupee sign as "Rs.", anything else the font lacks as "?". */
export function pdfSafe(text: string, supported: ReadonlySet<number>): string {
  let out = '';
  for (const ch of text
    .replace(/₹\s*/g, 'Rs. ')
    .replace(/→/g, '->')
    .replace(/[\r\n\t]+/g, ' ')) {
    const cp = ch.codePointAt(0) ?? 0x3f;
    out += supported.has(cp) ? ch : '?';
  }
  return out;
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

export async function buildApplicationPdf(
  s: ApplicationSummarySnapshot,
  cover?: PackageCover,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  const safe = (t: string) => pdfSafe(t, supported);

  const INK = rgb(0.06, 0.09, 0.16);
  const MUTED = rgb(0.39, 0.45, 0.55);
  const RULE = rgb(0.85, 0.88, 0.92);
  const HEAD_BG = rgb(0.95, 0.96, 0.98);

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;
  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };
  const ensure = (height: number) => {
    if (y - height < MARGIN + 24) newPage();
  };

  /** Breaks text into lines no wider than `width`; a word longer than a line is cut. */
  const wrap = (raw: string, font: typeof regular, size: number, width: number): string[] => {
    const text = safe(raw);
    if (!text) return [''];
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut -= 1;
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      const next = line ? `${line} ${w}` : w;
      if (line && font.widthOfTextAtSize(next, size) > width) {
        lines.push(line);
        line = w;
      } else {
        line = next;
      }
    }
    lines.push(line);
    return lines;
  };

  const draw = (text: string, x: number, font: typeof regular, size: number, color = INK) => {
    page.drawText(safe(text), { x, y, size, font, color });
  };

  // Title block.
  const num = applicationNumber(s.app.id);
  const loanType = PRODUCT_LABELS[s.app.productCategory] ?? s.app.productCategory;
  const status = STATUS_LABELS[s.app.status] ?? s.app.status;
  y -= 14;
  draw(`${loanType} application - ${num}`, MARGIN, bold, 17);
  y -= 16;
  draw(
    `Branch: ${s.branchName}   Opened ${fileDate(s.app.createdAt)}   Updated ${fileDate(s.app.updatedAt)}   Status: ${status}`,
    MARGIN,
    regular,
    9,
    MUTED,
  );
  y -= 8;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1.2, color: INK });
  y -= 14;

  const heading = (title: string) => {
    ensure(48);
    y -= 10;
    draw(title.toUpperCase(), MARGIN, bold, 9.5, MUTED);
    y -= 5;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.6, color: RULE });
    y -= 6;
  };

  /** Label and value pairs in a grid of `cols` columns. */
  const facts = (pairs: [string, string][], cols = 3) => {
    const cellW = CONTENT_W / cols;
    for (let i = 0; i < pairs.length; i += cols) {
      const row = pairs.slice(i, i + cols).map(([label, value]) => ({
        label,
        lines: wrap(value || '-', bold, 10, cellW - 10),
      }));
      const height = 12 + Math.max(...row.map((c) => c.lines.length)) * 13 + 6;
      ensure(height);
      row.forEach((cell, c) => {
        const x = MARGIN + c * cellW;
        let yy = y - 9;
        page.drawText(safe(cell.label.toUpperCase()), { x, y: yy, size: 7, font: regular, color: MUTED });
        for (const line of cell.lines) {
          yy -= 13;
          page.drawText(line, { x, y: yy, size: 10, font: bold, color: INK });
        }
      });
      y -= height;
    }
  };

  interface Column {
    header: string;
    width: number;
    right?: boolean;
  }
  /** A table whose header row repeats on every page; each row is as tall as its tallest wrapped cell. */
  const table = (columns: Column[], rows: string[][], empty: string) => {
    const total = columns.reduce((n, c) => n + c.width, 0);
    const scale = CONTENT_W / total;
    const widths = columns.map((c) => c.width * scale);
    const header = () => {
      ensure(28);
      page.drawRectangle({ x: MARGIN, y: y - 16, width: CONTENT_W, height: 17, color: HEAD_BG });
      let x = MARGIN;
      columns.forEach((c, i) => {
        const w = widths[i] ?? 0;
        const t = safe(c.header.toUpperCase());
        const tw = bold.widthOfTextAtSize(t, 7);
        page.drawText(t, {
          x: c.right ? x + w - 5 - tw : x + 5,
          y: y - 11,
          size: 7,
          font: bold,
          color: MUTED,
        });
        x += w;
      });
      y -= 18;
    };
    header();
    if (rows.length === 0) {
      ensure(30);
      y -= 12;
      draw(empty, MARGIN + 5, regular, 9, MUTED);
      y -= 10;
      return;
    }
    for (const row of rows) {
      const cells = row.map((value, i) => wrap(value, regular, 8.5, (widths[i] ?? 60) - 10));
      const height = Math.max(...cells.map((l) => l.length)) * 11 + 8;
      if (y - height < MARGIN + 24) {
        newPage();
        header();
      }
      let x = MARGIN;
      cells.forEach((lines, i) => {
        const w = widths[i] ?? 0;
        let yy = y - 11;
        for (const line of lines) {
          const lw = regular.widthOfTextAtSize(line, 8.5);
          page.drawText(line, {
            x: columns[i]?.right ? x + w - 5 - lw : x + 5,
            y: yy,
            size: 8.5,
            font: regular,
            color: INK,
          });
          yy -= 11;
        }
        x += w;
      });
      y -= height;
      page.drawLine({
        start: { x: MARGIN, y: y + 2 },
        end: { x: PAGE_W - MARGIN, y: y + 2 },
        thickness: 0.4,
        color: RULE,
      });
    }
    y -= 4;
  };

  // The attempt this package is for.
  const attempt = cover ? s.lenderCases.find((c) => c.attemptNo === cover.attemptNo) : undefined;
  if (attempt) {
    heading('Sent to');
    facts([
      ['Banking partner', attempt.lenderName],
      ['Attempt', `#${attempt.attemptNo}`],
      ['Channel', CHANNEL_LABELS[attempt.channel] ?? attempt.channel],
      ['Banking partner reference', attempt.reference],
      ['Submitted', attempt.submittedAt],
      ['Status', attempt.status],
    ]);
  }

  /** A smaller heading for a part of a section: a person's addresses, their bank account. */
  const subheading = (title: string) => {
    ensure(52);
    y -= 12;
    draw(title.toUpperCase(), MARGIN, bold, 8, INK);
    y -= 8;
  };

  /** The band that opens a person's section: their role and their name. */
  const personBanner = (role: string, name: string) => {
    ensure(110);
    y -= 14;
    const tag = safe(role.toUpperCase());
    const tagW = bold.widthOfTextAtSize(tag, 7.5);
    page.drawRectangle({ x: MARGIN, y: y - 17, width: CONTENT_W, height: 22, color: HEAD_BG });
    page.drawText(tag, { x: MARGIN + 8, y: y - 9, size: 7.5, font: bold, color: MUTED });
    const shown = wrap(name, bold, 11, CONTENT_W - tagW - 36)[0] ?? '';
    page.drawText(shown, { x: MARGIN + 8 + tagW + 14, y: y - 10, size: 11, font: bold, color: INK });
    y -= 26;
  };

  /** A paragraph of running text. */
  const paragraph = (text: string, size = 9) => {
    y -= 6;
    for (const line of wrap(text, regular, size, CONTENT_W)) {
      ensure(size + 6);
      draw(line, MARGIN, regular, size);
      y -= size + 4;
    }
  };

  heading('Loan requirement');
  facts([
    ['Loan type', loanType],
    ['Product', s.productLabel],
    ['Type of request', s.variant || 'New loan'],
    ['Loan amount requested', formatInr(s.app.requestedAmount) || s.app.requestedAmount],
    ['Tenure', s.app.tenureMonths ? `${s.app.tenureMonths} months` : 'Not set'],
    ['Purpose', s.app.purposeCode ? humanize(s.app.purposeCode) : 'Not set'],
    ['Applicant type', APPLICANT_TYPE_LABELS[s.app.applicantType] ?? humanize(s.app.applicantType)],
    ['Declared monthly income', s.declaredIncome || 'Not recorded'],
    ['Verified monthly income', s.verifiedIncome || 'Not verified'],
    ['Branch', s.branchName],
    ['Sourced by', s.salesOwner || '-'],
    ['Application date', fileDate(s.app.createdAt)],
  ]);

  if (s.balanceTransfer) {
    subheading('Existing loan to be taken over');
    facts([
      ['Current lender', s.balanceTransfer.existingLender],
      ['Principal outstanding', s.balanceTransfer.outstanding],
      ['Current EMI', s.balanceTransfer.currentEmi],
      ['EMIs paid so far', s.balanceTransfer.monthsPaid],
    ]);
  }
  if (s.topUpOf) {
    subheading('Top-up');
    facts([['Added to the loan on application', s.topUpOf]]);
  }
  if (s.insurance.length > 0) {
    subheading('Insurance taken with the loan');
    table(
      [
        { header: 'Cover', width: 150 },
        { header: 'Provider', width: 250 },
        { header: 'Premium', width: 100, right: true },
      ],
      s.insurance.map((i) => [i.type, i.provider, i.premium]),
      'No insurance taken.',
    );
  }

  if (s.parties.length === 0) {
    heading('Applicants and guarantors');
    table([{ header: 'Applicant', width: 100 }], [], 'No parties recorded.');
  }
  s.parties.forEach((p) => {
    const company = p.partyType !== 'Individual';
    const shown = p.identityShown === true;
    personBanner(p.role, p.name);

    subheading(company ? 'Business details' : 'Personal details');
    facts([
      [company ? 'Name of company or firm' : 'Full name', p.name],
      ['Type', p.partyType],
      ...(p.relationship
        ? ([['Relationship to the primary applicant', p.relationship]] as [string, string][])
        : []),
      [shown ? 'PAN' : 'PAN (masked)', p.pan],
      ...(company
        ? []
        : ([shown && p.dateOfBirth ? ['Date of birth', p.dateOfBirth] : ['Year of birth', p.birthYear]] as [
            string,
            string,
          ][])),
      [shown ? 'Mobile' : 'Mobile (masked)', p.mobile],
      [shown ? 'Email' : 'Email (masked)', p.email],
    ]);
    if (p.identityNote) {
      y -= 4;
      for (const line of wrap(p.identityNote, regular, 8.5, CONTENT_W - 10)) {
        ensure(14);
        draw(line, MARGIN + 5, regular, 8.5, MUTED);
        y -= 11;
      }
    }

    subheading('Addresses');
    table(
      [
        { header: 'Type', width: 60 },
        { header: 'Address', width: 280 },
        { header: 'Ownership', width: 90 },
        { header: 'Time there', width: 70 },
      ],
      p.addresses.map((a) => [a.type, a.address, a.ownership, a.years]),
      'No address recorded.',
    );

    subheading(company ? 'Business and income' : 'Employment and income');
    const business = company || p.gstin !== '' || p.udyam !== '' || /^self-employed/i.test(p.employment);
    facts([
      [company ? 'Business' : 'Employment type', p.employment],
      [company ? 'Business name' : 'Employer or business', p.workplace],
      [company ? 'Years in business' : 'Time in current work', p.vintage],
      ...(business
        ? ([
            ['Constitution', p.constitution || 'Not recorded'],
            ['GSTIN', p.gstin || 'Not recorded'],
            ['Udyam number', p.udyam || 'Not recorded'],
          ] as [string, string][])
        : []),
      ['Monthly income', p.monthlyIncome],
      ['Monthly EMIs and other obligations', p.monthlyObligations],
    ]);

    subheading('Bank account');
    if (p.bank) {
      facts([
        ['Account holder', p.bank.holder],
        ['Bank', p.bank.bank],
        ['Account number (masked)', p.bank.accountNumber],
        ['IFSC', p.bank.ifsc],
        ['Account type', p.bank.accountType],
      ]);
    } else {
      ensure(24);
      y -= 4;
      draw('No bank account recorded.', MARGIN + 5, regular, 9, MUTED);
      y -= 10;
    }
    y -= 8;
  });

  heading('Property pledged');
  table(
    [
      { header: 'Property type', width: 80 },
      { header: 'Address', width: 170 },
      { header: 'Ownership', width: 60 },
      { header: 'Occupancy', width: 80 },
      { header: 'Appraised on', width: 60 },
      { header: 'Market value', width: 70, right: true },
    ],
    s.collateral.map((c) => [
      c.type,
      c.address,
      c.ownership,
      c.occupancy || '-',
      c.appraised || '-',
      c.value,
    ]),
    'No property pledged.',
  );

  heading('Documents checklist');
  table(
    [
      { header: 'Document', width: 260 },
      { header: 'Requirement', width: 90 },
      { header: 'Status', width: 150 },
    ],
    s.checklist.map((d) => [d.document, d.mandatory ? 'Mandatory' : 'Optional', d.status]),
    'No checklist items recorded.',
  );

  heading('Consents recorded');
  table(
    [
      { header: 'Person', width: 110 },
      { header: 'Consent', width: 190 },
      { header: 'Status', width: 55 },
      { header: 'Date', width: 65 },
      { header: 'How taken', width: 80 },
    ],
    s.parties.flatMap((p) => p.consents.map((c) => [p.name, c.consent, c.status, c.given, c.channel])),
    'No consent recorded.',
  );

  heading('Declaration');
  paragraph(
    'I/We confirm that the details given in this form are true and complete to the best of my/our knowledge, and that I/We have ' +
      'not hidden any fact that matters to this application. I/We have given the consents listed above. I/We understand that the ' +
      'banking partner may ask for more documents or checks before it decides.',
  );
  y -= 6;
  const signers = s.parties.map((p) => ({ role: p.role, name: p.name }));
  const SIGN_COLS = 2;
  const signW = CONTENT_W / SIGN_COLS;
  for (let i = 0; i < signers.length; i += SIGN_COLS) {
    const row = signers.slice(i, i + SIGN_COLS).map((p) => ({
      ...p,
      lines: wrap(`${p.role}: ${p.name}`, bold, 8.5, signW - 28),
    }));
    const height = 82 + Math.max(...row.map((r) => r.lines.length)) * 11;
    ensure(height);
    row.forEach((r, c) => {
      const x = MARGIN + c * signW;
      const right = x + signW - 24;
      page.drawLine({ start: { x, y: y - 34 }, end: { x: right, y: y - 34 }, thickness: 0.6, color: MUTED });
      let yy = y - 45;
      for (const line of r.lines) {
        page.drawText(line, { x, y: yy, size: 8.5, font: bold, color: INK });
        yy -= 11;
      }
      page.drawText('Signature', { x, y: yy, size: 7.5, font: regular, color: MUTED });
      yy -= 16;
      const dateW = regular.widthOfTextAtSize('Date', 7.5);
      page.drawText('Date', { x, y: yy, size: 7.5, font: regular, color: MUTED });
      page.drawLine({
        start: { x: x + dateW + 4, y: yy - 2 },
        end: { x: x + 86, y: yy - 2 },
        thickness: 0.5,
        color: MUTED,
      });
      page.drawText('Place', { x: x + 98, y: yy, size: 7.5, font: regular, color: MUTED });
      page.drawLine({
        start: { x: x + 124, y: yy - 2 },
        end: { x: right, y: yy - 2 },
        thickness: 0.5,
        color: MUTED,
      });
    });
    y -= height;
  }

  heading('Banking partner attempts');
  table(
    [
      { header: 'Attempt', width: 45 },
      { header: 'Banking partner', width: 120 },
      { header: 'Status', width: 100 },
      { header: 'Channel', width: 80 },
      { header: 'Reference', width: 100 },
      { header: 'Submitted', width: 60 },
    ],
    s.lenderCases.map((c) => [
      `#${c.attemptNo}`,
      c.lenderName,
      c.status,
      CHANNEL_LABELS[c.channel] ?? c.channel,
      c.reference,
      c.submittedAt,
    ]),
    'No banking partner attempts recorded.',
  );

  heading('Status history');
  table(
    [
      { header: 'Transition', width: 190 },
      { header: 'Date and time', width: 110 },
      { header: 'Reason', width: 200 },
    ],
    s.history.map((h) => [h.transition, h.when, h.reason]),
    'No status history recorded.',
  );

  // Every page says what it is and how many there are.
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const t = safe(`${num}   Generated ${s.generatedAt}   Page ${i + 1} of ${pages.length}`);
    p.drawText(t, { x: MARGIN, y: MARGIN - 10, size: 7.5, font: regular, color: MUTED });
  });

  return doc.save();
}
