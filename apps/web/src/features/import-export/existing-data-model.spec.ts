import { describe, expect, it } from 'vitest';
import { templateCsv, templateFilename, undoOpen, undoSummary } from './existing-data-model';

describe('F-02 existing data tab', () => {
  it('TEST-F02-WEB-01 the template carries every column heading and one example row', () => {
    const [head, example] = templateCsv('OPENING_PAYABLE').trim().split('\n');
    expect(head).toBe('reference,partnerCode,lenderName,amount,asOfDate');
    expect(example).toBe('OB-0001,P-0001,Synthetic Bank,12500.00,2026-11-30');
    expect(templateFilename('LENDER_CASE')).toBe('import-template-lender-case.csv');
  });

  it('TEST-F02-WEB-02 undo is offered for 24 hours after the commit', () => {
    const now = new Date('2026-12-05T12:00:00Z');
    expect(undoOpen('2026-12-04T12:30:00Z', now)).toBe(true);
    expect(undoOpen('2026-12-04T11:30:00Z', now)).toBe(false);
    expect(undoOpen(null, now)).toBe(false);
    expect(undoSummary({ deleted: 3, changed: 1, inUse: 1, gone: 0 })).toBe(
      '3 removed, 2 kept (1 changed since, 1 in use)',
    );
  });
});
