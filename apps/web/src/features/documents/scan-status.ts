// What a file's scan status means on screen (P4-07). Pure and React-free so the rules can be tested.
// Only a CLEAN file is ever served, shared, reviewed, read by machine or sent to a lender; the API enforces it, and this says it plainly.
import type { DocumentScanStatus } from '@dsa/contracts';
import type { Tone } from './model';

export const SCAN_LABELS: Record<DocumentScanStatus, string> = {
  PENDING: 'Scan pending',
  CLEAN: 'Scanned: clean',
  QUARANTINED: 'Held: not cleared',
  INFECTED: 'Malware found',
};

export const scanTone = (status: DocumentScanStatus): Tone =>
  status === 'CLEAN'
    ? 'success'
    : status === 'INFECTED'
      ? 'error'
      : status === 'QUARANTINED'
        ? 'warning'
        : 'info';

/** One sentence under the badge: what the status means for what can be done with the file. */
export const SCAN_EXPLANATION: Record<DocumentScanStatus, string> = {
  PENDING: 'The file is waiting for its malware scan. It cannot be opened until it is clean.',
  CLEAN: 'The malware scan found nothing. The file can be opened, reviewed and shared.',
  QUARANTINED:
    'The scan could not clear this file (for example its content does not match its type). It is kept apart and is not opened or shared. Scan it again, or ask for a new copy.',
  INFECTED:
    'The malware scan found something in this file. It is kept apart and cannot be opened, reviewed or shared. Ask for a clean copy.',
};

/**
 * The error to show when an upload was stored but did not pass the scan, or null when it is fine. The item stays where it was in both cases, so
 * the person must not be told the upload "now waits for review".
 */
export function uploadScanProblem(status: DocumentScanStatus | string): string | null {
  if (status === 'INFECTED') {
    return 'The malware scan found something in this file. It was kept apart and not submitted. Upload a clean PDF, JPEG or PNG.';
  }
  if (status === 'QUARANTINED') {
    return 'The file did not pass the scan and was held. Upload a clean PDF, JPEG or PNG.';
  }
  return null;
}

/** The scan can be run again on a file that has a verdict, by someone who may upload documents. */
export function canRescan(
  version: { scanStatus: DocumentScanStatus },
  can: (code: string) => boolean,
): boolean {
  return version.scanStatus !== 'PENDING' && can('document.upload');
}

/** What a re-scan changed, in a sentence. The move is the API's answer; nothing is assumed. */
export function rescanSummary(before: DocumentScanStatus, after: DocumentScanStatus): string {
  if (before === after) {
    return after === 'CLEAN'
      ? 'Scanned again: still clean.'
      : `Scanned again: still ${SCAN_LABELS[after].toLowerCase()}.`;
  }
  if (before === 'CLEAN') {
    return 'Scanned again: the file is now held and is no longer served. Its checklist item asks for a new file.';
  }
  if (after === 'CLEAN') return 'Scanned again: the file passed and can be used again.';
  return `Scanned again: now ${SCAN_LABELS[after].toLowerCase()}.`;
}
