// P4-07: what a file's scan status means on screen. Pure rules, no React.
import { DOCUMENT_SCAN_STATUSES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  SCAN_EXPLANATION,
  SCAN_LABELS,
  canRescan,
  rescanSummary,
  scanTone,
  uploadScanProblem,
} from './scan-status';

describe('P4-07 scan status on screen', () => {
  it('TEST-DOC-150 every status has a label, a tone and an explanation, and only a clean file is called usable', () => {
    for (const status of DOCUMENT_SCAN_STATUSES) {
      expect(SCAN_LABELS[status], status).toBeTruthy();
      expect(SCAN_EXPLANATION[status], status).toBeTruthy();
    }
    expect(scanTone('CLEAN')).toBe('success');
    expect(scanTone('INFECTED')).toBe('error');
    expect(scanTone('QUARANTINED')).toBe('warning');
    expect(scanTone('PENDING')).toBe('info');
    // A file that is held or infected is never described as something that can be opened.
    expect(SCAN_EXPLANATION.INFECTED).toMatch(/cannot be opened/);
    expect(SCAN_EXPLANATION.QUARANTINED).toMatch(/not opened or shared/);
    expect(SCAN_EXPLANATION.CLEAN).toMatch(/can be opened/);
  });

  it('TEST-DOC-151 an upload that was stored but did not pass the scan is an error (held or infected), never a success', () => {
    expect(uploadScanProblem('INFECTED')).toMatch(/malware/);
    expect(uploadScanProblem('QUARANTINED')).toMatch(/did not pass the scan/);
    expect(uploadScanProblem('CLEAN')).toBeNull();
    expect(uploadScanProblem('PENDING')).toBeNull();
    // Neither message tells the person the file "waits for review".
    for (const status of ['INFECTED', 'QUARANTINED'])
      expect(uploadScanProblem(status)).not.toMatch(/review/i);
  });

  it('TEST-DOC-152 the scan can be run again only by someone who may upload documents, and not while a file is waiting for its first scan', () => {
    const can =
      (...codes: string[]) =>
      (code: string) =>
        codes.includes(code);
    expect(canRescan({ scanStatus: 'CLEAN' }, can('document.upload'))).toBe(true);
    expect(canRescan({ scanStatus: 'QUARANTINED' }, can('document.upload'))).toBe(true);
    expect(canRescan({ scanStatus: 'INFECTED' }, can('document.upload'))).toBe(true);
    expect(canRescan({ scanStatus: 'PENDING' }, can('document.upload'))).toBe(false);
    // Viewing, downloading or reviewing is not enough.
    expect(
      canRescan({ scanStatus: 'CLEAN' }, can('document.view', 'document.download', 'document.review')),
    ).toBe(false);
  });

  it('TEST-DOC-153 a re-scan says what changed: nothing, clean to held, held to clean', () => {
    expect(rescanSummary('CLEAN', 'CLEAN')).toBe('Scanned again: still clean.');
    expect(rescanSummary('INFECTED', 'INFECTED')).toMatch(/still malware found/);
    expect(rescanSummary('CLEAN', 'INFECTED')).toMatch(/no longer served/);
    expect(rescanSummary('CLEAN', 'QUARANTINED')).toMatch(/asks for a new file/);
    expect(rescanSummary('QUARANTINED', 'CLEAN')).toMatch(/can be used again/);
    expect(rescanSummary('QUARANTINED', 'INFECTED')).toMatch(/now malware found/);
  });
});
