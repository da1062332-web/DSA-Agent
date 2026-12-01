// P4-07: the masked fields a machine read from a PAN card or a bank statement, as rows for the screen. Synthetic values only.
import type { ExtractedFields } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { EXTRACTED_NOTE, extractedPanel, extractedRows, formatDay } from './extracted-fields';

const pan = (over: Partial<Extract<ExtractedFields, { kind: 'PAN_CARD' }>> = {}): ExtractedFields => ({
  kind: 'PAN_CARD',
  panMasked: 'ABCDE****F',
  holderName: 'ASHA RAO',
  ...over,
});
const bank: ExtractedFields = {
  kind: 'BANK_STATEMENT',
  bankName: 'Synthetic Bank',
  holderName: 'ASHA RAO',
  periodFrom: '2026-01-01',
  periodTo: '2026-03-31',
};

describe('P4-07 extracted fields on screen', () => {
  it('TEST-DOC-154 a PAN card gives exactly the masked PAN and the name, and a bank statement exactly the bank, holder and period', () => {
    expect(extractedRows(pan()).map((r) => [r.id, r.value])).toEqual([
      ['pan', 'ABCDE****F'],
      ['holder', 'ASHA RAO'],
    ]);
    expect(extractedRows(bank).map((r) => [r.id, r.value])).toEqual([
      ['bank', 'Synthetic Bank'],
      ['holder', 'ASHA RAO'],
      ['from', '01 Jan 2026'],
      ['to', '31 Mar 2026'],
    ]);
  });

  it('TEST-DOC-155 a PAN that is not in the masked form is not shown at all, whatever the API sent', () => {
    for (const bad of ['ABCDE1234F', 'ABCDE****', '*****1234F', 'abcde****f', '']) {
      const row = extractedRows(pan({ panMasked: bad })).find((r) => r.id === 'pan')!;
      expect(row.value, bad).toBeNull();
    }
    expect(extractedRows(pan({ panMasked: null })).find((r) => r.id === 'pan')!.value).toBeNull();
  });

  it('TEST-DOC-156 a value the machine could not read is null (the screen says "Not read"), and a day that is not an ISO day is not shown', () => {
    const rows = extractedRows({
      ...bank,
      bankName: null,
      periodFrom: null,
      periodTo: '2026-13-40' as string,
    });
    expect(rows.find((r) => r.id === 'bank')!.value).toBeNull();
    expect(rows.find((r) => r.id === 'from')!.value).toBeNull();
    expect(rows.find((r) => r.id === 'to')!.value).toBeNull();
    expect(formatDay('2026-02-09')).toBe('09 Feb 2026');
    expect(formatDay('09/02/2026')).toBeNull();
    expect(formatDay(null)).toBeNull();
  });

  it('TEST-DOC-157 the panel is shown only for a clean PAN card or bank statement: fields when read, a plain line when not, nothing otherwise', () => {
    const clean = { scanStatus: 'CLEAN' as const, extracted: pan(), extractedAt: '2026-12-01T10:00:00Z' };
    expect(extractedPanel('PAN_CARD', clean)).toMatchObject({
      kind: 'FIELDS',
      readAt: '2026-12-01T10:00:00Z',
    });
    expect(extractedPanel('BANK_STATEMENT', { ...clean, extracted: bank })).toMatchObject({ kind: 'FIELDS' });
    expect(extractedPanel('PAN_CARD', { scanStatus: 'CLEAN', extracted: null })).toMatchObject({
      kind: 'NOT_READ',
    });
    // Not clean: nothing, even if fields are somehow present.
    for (const scanStatus of ['PENDING', 'QUARANTINED', 'INFECTED'] as const) {
      expect(extractedPanel('PAN_CARD', { ...clean, scanStatus })).toEqual({ kind: 'HIDDEN' });
    }
    // Another document type, and an Aadhaar card above all, never shows one.
    for (const type of ['AADHAAR_MASKED', 'SALARY_SLIP', 'PHOTO', 'OTHER']) {
      expect(extractedPanel(type, clean), type).toEqual({ kind: 'HIDDEN' });
    }
  });

  it('TEST-DOC-158 the note says it was read by a machine and must be checked', () => {
    expect(EXTRACTED_NOTE).toMatch(/Read by a machine/);
    expect(EXTRACTED_NOTE).toMatch(/Check it against the document/);
  });
});
