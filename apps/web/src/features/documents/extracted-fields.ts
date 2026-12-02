// The masked fields a machine read from a PAN card or a bank statement (P4-07), as rows for the screen. Pure and React-free.
// A FIXED list per kind. Nothing outside it is ever shown, and a PAN that is not in the masked form ABCDE****F is not shown at all, whatever
// the API sent: the screen is the last place a full number could leak.
import { EXTRACTABLE_DOCUMENT_TYPES, type DocumentScanStatus, type ExtractedFields } from '@dsa/contracts';

export const EXTRACTED_NOTE =
  'Read by a machine from the file, so it can be wrong. Check it against the document before relying on it.';

export interface ExtractedRow {
  /** Stable id, used in data-testid. */
  id: string;
  label: string;
  /** null when the machine could not read this field. */
  value: string | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-03-04 as 04 Mar 2026. Anything that is not an ISO day is not shown. */
export function formatDay(iso: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${m[3]} ${month} ${m[1]}` : null;
}

/** The PAN, only in the masked form the API promises. */
const maskedPan = (value: string | null): string | null =>
  value && /^[A-Z]{5}\*{4}[A-Z]$/.test(value) ? value : null;

export function extractedRows(fields: ExtractedFields): ExtractedRow[] {
  if (fields.kind === 'PAN_CARD') {
    return [
      { id: 'pan', label: 'PAN (masked)', value: maskedPan(fields.panMasked) },
      { id: 'holder', label: 'Name on the card', value: fields.holderName },
    ];
  }
  return [
    { id: 'bank', label: 'Bank', value: fields.bankName },
    { id: 'holder', label: 'Account holder', value: fields.holderName },
    { id: 'from', label: 'Statement from', value: formatDay(fields.periodFrom) },
    { id: 'to', label: 'Statement to', value: formatDay(fields.periodTo) },
  ];
}

export type ExtractedPanel =
  /** Fields were read. */
  | { kind: 'FIELDS'; rows: ExtractedRow[]; readAt: string | null }
  /** A PAN card or bank statement that is clean and has not been read. */
  | { kind: 'NOT_READ'; text: string }
  /** Nothing to show: another document type, or a file that is not clean. */
  | { kind: 'HIDDEN' };

export function extractedPanel(
  documentTypeCode: string,
  version: {
    scanStatus: DocumentScanStatus;
    extracted?: ExtractedFields | null;
    extractedAt?: string | null;
  },
): ExtractedPanel {
  if (!EXTRACTABLE_DOCUMENT_TYPES[documentTypeCode]) return { kind: 'HIDDEN' };
  // A file that is not clean is never read, and what was read from one that stopped being clean is already removed by the API.
  if (version.scanStatus !== 'CLEAN') return { kind: 'HIDDEN' };
  if (!version.extracted) {
    return {
      kind: 'NOT_READ',
      text: 'Nothing has been read from this file. It is read automatically when the organisation has text reading set up.',
    };
  }
  return { kind: 'FIELDS', rows: extractedRows(version.extracted), readAt: version.extractedAt ?? null };
}
