// Re-test 4 of the manual test report (2026-12-03), CMP-01: the application picker named applications by raw id.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applicationLabel, statusWords } from './application-label';

const ID = 'app_01M8TP8YWAZ8VK375D05AGSYZT';

describe('application picker label (CMP-01)', () => {
  it('TEST-MTR4-CMP-01a names the customer, the product and the loan-file number', () => {
    expect(applicationLabel({ id: ID, customerId: 'cus_1', productCategory: 'PL' }, 'Ravi Kumar')).toBe(
      'Ravi Kumar · PL · APP-05AGSYZT',
    );
  });

  it('TEST-MTR4-CMP-01b without a known customer it still shows the number, never the raw id', () => {
    const label = applicationLabel({ id: ID, customerId: 'cus_unknown', productCategory: 'PL' }, undefined);
    expect(label).toBe('PL · APP-05AGSYZT');
    expect(label).not.toContain('app_');
    expect(applicationLabel({ id: ID }, null)).toBe('APP-05AGSYZT');
  });

  it('TEST-MTR4-CMP-01c a status code reads as words', () => {
    expect(statusWords('IN_PROGRESS')).toBe('In progress');
    expect(statusWords(undefined)).toBe('');
  });

  it('TEST-MTR4-CMP-01d the shared picker uses the label and looks the customer up, and shows no raw application id', () => {
    const src = readFileSync(path.join(import.meta.dirname, 'selectors.tsx'), 'utf8');
    const picker = src.slice(
      src.indexOf('export function ApplicationSelect'),
      src.indexOf('// 6. CUSTOMER SELECTOR'),
    );
    expect(picker).toMatch(/useLookupItems<CustomerItem>\(\s*'\/v1\/customers'/);
    expect(picker).toContain('applicationLabel(');
    expect(picker).not.toContain('App #');
  });

  it('TEST-MTR4-CMP-01e lists and pages name an application by the loan-file number too', () => {
    const src = readFileSync(path.join(import.meta.dirname, 'display.tsx'), 'utf8');
    expect(src).toContain('const appIdDisplay = applicationNumber(id);');
    expect(src).not.toContain('App #');
  });
});
