// P4-07: what is KEPT from the text of a PAN card or a bank statement. The vendor returns text; only a fixed list of masked fields survives, and
// everything else (a date of birth, a father's name, an account number, a balance, an IFSC) is dropped. Synthetic text only.
import type { ExtractedFields } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  assertMaskedOnly,
  foundFields,
  parseBankStatement,
  parseDocumentText,
  parsePanCard,
  toIsoDay,
} from '../src/modules/origination/applications/document-extraction';

const NL = String.fromCharCode(10);
const text = (...lines: string[]) => lines.join(NL);

const PAN_CARD = text(
  'INCOME TAX DEPARTMENT',
  'GOVT. OF INDIA',
  'Permanent Account Number Card',
  'ABCDE1234F',
  'Name',
  'ASHA RAO',
  "Father's Name",
  'RAMESH RAO',
  'Date of Birth',
  '01/01/1990',
  'Signature',
);
const STATEMENT = text(
  'HDFC BANK LTD',
  'Statement of Account',
  'Account Holder Name: ASHA RAO',
  'Account Number: 50100123456789',
  'IFSC: HDFC0001234',
  'Statement Period: 01/04/2026 to 30/09/2026',
  'Opening Balance 12,345.00',
  '01/04/2026 UPI/123456789012/SYNTHETIC SHOP 450.00 Dr',
);

describe('P4-07 PAN card text', () => {
  it('TEST-DOC-040 a PAN card gives the masked PAN and the holder, and nothing of the father, the date of birth or the full number', () => {
    const fields = parsePanCard(PAN_CARD);
    expect(fields).toEqual({ kind: 'PAN_CARD', panMasked: 'ABCDE****F', holderName: 'ASHA RAO' });
    const stored = JSON.stringify(fields);
    for (const dropped of ['1234', 'RAMESH', '1990', '01/01', 'Father'])
      expect(stored).not.toContain(dropped);
    expect(foundFields(fields)).toEqual(['panMasked', 'holderName']);
  });

  it('TEST-DOC-041 a name on the same line as its label is read, a missing name or PAN is null, and a label read as a value is not a name', () => {
    expect(parsePanCard(text('ABCDE1234F', 'Name: ASHA RAO'))).toMatchObject({
      panMasked: 'ABCDE****F',
      holderName: 'ASHA RAO',
    });
    expect(parsePanCard(text('abcde1234f', 'name', 'asha rao'))).toMatchObject({
      panMasked: 'ABCDE****F',
      holderName: 'asha rao',
    });
    expect(parsePanCard(text('Permanent Account Number Card'))).toEqual({
      kind: 'PAN_CARD',
      panMasked: null,
      holderName: null,
    });
    // "Name" followed straight by the father's label has no holder.
    expect(parsePanCard(text('ABCDE1234F', 'Name', "Father's Name", 'RAMESH RAO'))).toMatchObject({
      holderName: null,
    });
    // A name with digits is not a name: an Aadhaar-like number can never be kept as a holder.
    expect(parsePanCard(text('ABCDE1234F', 'Name', '1234 5678 9012'))).toMatchObject({ holderName: null });
    expect(parsePanCard(text('Name: ASHA 1234 RAO'))).toMatchObject({ holderName: null });
  });
});

describe('P4-07 bank statement text', () => {
  it('TEST-DOC-042 a statement gives the bank, the holder and the period, and nothing of the account number, the IFSC, a balance or a transaction', () => {
    const fields = parseBankStatement(STATEMENT);
    expect(fields).toEqual({
      kind: 'BANK_STATEMENT',
      bankName: 'HDFC BANK LTD',
      holderName: 'ASHA RAO',
      periodFrom: '2026-04-01',
      periodTo: '2026-09-30',
    });
    const stored = JSON.stringify(fields);
    for (const dropped of ['50100123456789', 'HDFC0001234', '12,345', 'UPI', '123456789012', 'SYNTHETIC'])
      expect(stored).not.toContain(dropped);
  });

  it('TEST-DOC-043 other ways of writing the period are read, an impossible or reversed period is dropped whole, and a missing field is null', () => {
    const period = (line: string) =>
      parseBankStatement(text('State Bank of India', line)) as Extract<
        ExtractedFields,
        { kind: 'BANK_STATEMENT' }
      >;
    expect(period('Period: 01-Apr-2026 to 30-Sep-2026')).toMatchObject({
      periodFrom: '2026-04-01',
      periodTo: '2026-09-30',
    });
    expect(period('Statement Period : 1 April 2026 - 30 September 2026')).toMatchObject({
      periodFrom: '2026-04-01',
      periodTo: '2026-09-30',
    });
    expect(period('From 2026-04-01 to 2026-09-30')).toMatchObject({
      periodFrom: '2026-04-01',
      periodTo: '2026-09-30',
    });
    expect(period('Statement Period: 30/09/2026 to 01/04/2026')).toMatchObject({
      periodFrom: null,
      periodTo: null,
    });
    expect(period('Statement Period: 31/02/2026 to 30/09/2026')).toMatchObject({
      periodFrom: null,
      periodTo: null,
    });
    expect(period('Statement Period: 01/04/1999 to 30/09/2026')).toMatchObject({
      periodFrom: null,
      periodTo: null,
    });
    expect(period('no period here')).toMatchObject({
      bankName: 'State Bank of India',
      holderName: null,
      periodFrom: null,
      periodTo: null,
    });
    expect(parseBankStatement('nothing useful')).toEqual({
      kind: 'BANK_STATEMENT',
      bankName: null,
      holderName: null,
      periodFrom: null,
      periodTo: null,
    });
  });

  it('TEST-DOC-044 only the head of the page names the bank, and a line with digits is not a bank name', () => {
    const lateBank = text(...Array.from({ length: 25 }, (_, i) => `line ${i}`), 'Some Other Bank Ltd');
    expect(parseBankStatement(lateBank)).toMatchObject({ bankName: null });
    expect(parseBankStatement(text('Account 123456 at Bank 99'))).toMatchObject({ bankName: null });
  });
});

describe('P4-07 dates and the last line of defence', () => {
  it('TEST-DOC-045 every written form of a day becomes an ISO day, and what is not a real day is null', () => {
    for (const [raw, iso] of [
      ['01/04/2026', '2026-04-01'],
      ['1-4-2026', '2026-04-01'],
      ['01.04.2026', '2026-04-01'],
      ['01-Apr-2026', '2026-04-01'],
      ['1 April 2026', '2026-04-01'],
      ['2026-04-01', '2026-04-01'],
      ['29/02/2028', '2028-02-29'],
    ] as const) {
      expect(toIsoDay(raw), raw).toBe(iso);
    }
    for (const raw of [
      '31/02/2026',
      '29/02/2027',
      '2026-13-01',
      '01/01/1999',
      '01/01/2101',
      '01-Foo-2026',
      'abc',
      '',
    ])
      expect(toIsoDay(raw), raw).toBeNull();
  });

  it('TEST-DOC-046 nothing with a full PAN, an Aadhaar-shaped number or an account-like number is ever stored, even if it got past the parser', () => {
    const ok: ExtractedFields = { kind: 'PAN_CARD', panMasked: 'ABCDE****F', holderName: 'Asha Rao' };
    expect(() => assertMaskedOnly(ok)).not.toThrow();
    for (const holderName of ['ABCDE1234F', '1234 5678 9012', 'Asha 123456789012', 'dob 01/01/1990']) {
      expect(() => assertMaskedOnly({ ...ok, holderName }), holderName).toThrow(/must not be kept/);
    }
  });

  it('TEST-DOC-047 the dispatcher picks the parser by kind', () => {
    expect(parseDocumentText('PAN_CARD', PAN_CARD).kind).toBe('PAN_CARD');
    expect(parseDocumentText('BANK_STATEMENT', STATEMENT).kind).toBe('BANK_STATEMENT');
  });
});
