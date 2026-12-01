// apps/api/src/modules/origination/applications/document-extraction.ts — owner: Prathamesh (P4-07, documents lane).
// Reading a PAN card or a bank statement page by machine. A vendor returns the TEXT of the file (DocumentOcrPort); this file decides what is KEPT
// from it: a FIXED list of fields, each masked, and nothing else. The text itself is never stored, logged, audited or returned.
//   PAN card         panMasked (ABCDE****F) and the holder's name as printed.
//   Bank statement   the bank's name, the holder's name and the statement period (two dates).
// Never read, whatever the text holds: a date of birth, a full PAN, an Aadhaar number, an account number, a UTR, a balance (ADR-4D-10 and the
// rule that bank details are not stored in the MVP). A value that is not found is null; a file where nothing is found stores nothing.
//
// Only a CLEAN version is read. Only the types PAN_CARD and BANK_STATEMENT are read: an Aadhaar file is never sent to a vendor.
import {
  AppError,
  EXTRACTABLE_DOCUMENT_TYPES,
  ExtractedFieldsSchema,
  S3_FREE_TEXT_PATTERNS,
  type ExtractedFields,
  type ExtractedKind,
  type OcrMimeType,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import { documentDeps, emit } from './documents';

// ── the text to the fields ────────────────────────────────────────────────────────────────────────────────────────────────────────
const NEWLINE = /\r\n|\r|\n|\f/;
const linesOf = (text: string): string[] =>
  text
    .split(NEWLINE)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l !== '');

/** A name as printed: letters, spaces and a few marks; no digits; a sensible length. Null when what follows a label is not a name. */
function asName(candidate: string | undefined): string | null {
  if (!candidate) return null;
  const cleaned = candidate.replace(/^[:\-\s]+/, '').trim();
  if (cleaned.length < 2 || cleaned.length > 120) return null;
  if (!/^[A-Za-z][A-Za-z .'-]*$/.test(cleaned)) return null;
  // A label read as if it were a value.
  if (
    /\b(father|mother|date|birth|signature|account|number|permanent|income|department|government)\b/i.test(
      cleaned,
    )
  )
    return null;
  return cleaned;
}

/** The value after a label on the same line ("Name: ASHA RAO"), or on the next line when the label stands alone. */
function valueAfter(lines: string[], label: RegExp): string | undefined {
  for (let i = 0; i < lines.length; i++) {
    const m = new RegExp(`^(?:${label.source})\\s*[:\\-]?\\s*(.*)$`, 'i').exec(lines[i]!);
    if (!m) continue;
    const inline = m[1]!.trim();
    if (inline !== '') return inline;
    if (lines[i + 1]) return lines[i + 1];
  }
  return undefined;
}

/**
 * The holder: the value of the line "Name" (on the same line or the next). "Father's Name" and "Mother's Name" are never read, and the label that
 * follows "Name" on a card is not mistaken for a value.
 */
function panHolder(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/father|mother/i.test(line)) continue;
    const m = /^name\s*[:-]?\s*(.*)$/i.exec(line);
    if (!m) continue;
    return asName(m[1]!.trim() !== '' ? m[1] : lines[i + 1]);
  }
  return null;
}

export function parsePanCard(text: string): ExtractedFields {
  const pan = /\b([A-Z]{5})([0-9]{4})([A-Z])\b/.exec(text.toUpperCase());
  const lines = linesOf(text);
  return ExtractedFieldsSchema.parse({
    kind: 'PAN_CARD',
    panMasked: pan ? `${pan[1]}****${pan[3]}` : null,
    holderName: panHolder(lines),
  });
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** A date written as dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy, dd-Mon-yyyy, dd Mon yyyy or yyyy-mm-dd, as an ISO day; null when it is not a real day. */
export function toIsoDay(raw: string): string | null {
  const s = raw.trim();
  let y: number;
  let m: number;
  let d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (hit) {
    [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])] as [number, number, number];
  } else if ((hit = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) {
    [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])] as [number, number, number];
  } else if ((hit = /^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ ,-]+(\d{4})$/.exec(s))) {
    const month = MONTHS[hit[2]!.toLowerCase()];
    if (!month) return null;
    [d, m, y] = [Number(hit[1]), month, Number(hit[3])] as [number, number, number];
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  if (y < 2000 || y > 2100) return null;
  return date.toISOString().slice(0, 10);
}

const BANK_LINE =
  /^(?:[A-Z][A-Za-z&.']*\s+){0,4}(?:Bank|BANK)(?:\s+(?:of|OF)\s+[A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)?(?:\s+(?:Ltd\.?|LTD\.?|Limited|LIMITED))?$/;

const DATE = String.raw`(\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[ -][A-Za-z]{3}[A-Za-z]*[ ,-]+\d{4})`;

export function parseBankStatement(text: string): ExtractedFields {
  const lines = linesOf(text);
  // The bank: the first line in the head of the page that is a bank's name and nothing else (capitalised words, no digits).
  let bankName: string | null = null;
  for (const line of lines.slice(0, 20)) {
    if (line.length <= 80 && BANK_LINE.test(line)) {
      bankName = line;
      break;
    }
  }
  const holder = asName(
    valueAfter(lines, /(?:account\s*holder(?:'s)?\s*name|account\s*holder|customer\s*name|account\s*name)/i),
  );
  const flat = lines.join(' ');
  const period = new RegExp(
    String.raw`(?:statement\s*period|period|from)\s*[:\-]?\s*${DATE}\s*(?:to|till|-|–)\s*${DATE}`,
    'i',
  ).exec(flat);
  let periodFrom: string | null = null;
  let periodTo: string | null = null;
  if (period) {
    const from = toIsoDay(period[1]!);
    const to = toIsoDay(period[2]!);
    if (from && to && from <= to) {
      periodFrom = from;
      periodTo = to;
    }
  }
  return ExtractedFieldsSchema.parse({
    kind: 'BANK_STATEMENT',
    bankName,
    holderName: holder,
    periodFrom,
    periodTo,
  });
}

export function parseDocumentText(kind: ExtractedKind, text: string): ExtractedFields {
  return kind === 'PAN_CARD' ? parsePanCard(text) : parseBankStatement(text);
}

/** The names of the fields that hold a value: what the audit event says, never the values. */
export const foundFields = (fields: ExtractedFields): string[] =>
  Object.entries(fields)
    .filter(([k, v]) => k !== 'kind' && v !== null)
    .map(([k]) => k);

/** Last line of defence before a write: no sensitive pattern may appear in what is about to be stored (the one definition in s3-text.ts). */
export function assertMaskedOnly(fields: ExtractedFields): void {
  const text = JSON.stringify(fields);
  if (S3_FREE_TEXT_PATTERNS.some((pattern) => pattern.test(text))) {
    throw AppError.of(
      'INTERNAL_ERROR',
      'The fields read from the document were not stored because they held a value that must not be kept.',
    );
  }
}

// ── the service ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface ExtractionResult {
  versionId: string;
  kind: ExtractedKind;
  fields: ExtractedFields;
  extractedAt: string;
}

const OCR_MIME: ReadonlySet<string> = new Set<OcrMimeType>(['image/jpeg', 'image/png', 'application/pdf']);

/**
 * Reads one CLEAN version of a PAN card or a bank statement and stores the masked fields on it, in the caller's transaction. Nothing is written
 * unless fields were found, so a vendor failure, a file that cannot be read and a file with nothing in it all leave the version as it was.
 * `v` is the version row joined with its document (document_type_code, application_id, id as doc_id).
 */
export async function extractVersion(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  v: Record<string, unknown>,
): Promise<ExtractionResult> {
  const kind = EXTRACTABLE_DOCUMENT_TYPES[String(v.document_type_code)];
  if (!kind) {
    throw AppError.of('VALIDATION_ERROR', 'Only a PAN card and a bank statement are read by machine.', [
      { field: 'documentTypeCode', issue: 'NOT_EXTRACTABLE' },
    ]);
  }
  if (v.scan_status !== 'CLEAN') {
    throw AppError.of('DOCUMENT_QUARANTINED', 'A version that did not pass the scan is never read.');
  }
  if (v.purged_at) throw AppError.of('INVALID_STATE', 'This version has been purged.');
  if (!OCR_MIME.has(String(v.detected_mime))) {
    throw AppError.of('VALIDATION_ERROR', 'Only a JPEG, a PNG or a PDF can be read.', [
      { field: 'detectedMime', issue: 'NOT_EXTRACTABLE' },
    ]);
  }
  const ocr = deps.documentOcrPort;
  if (!ocr || !(await ocr.isConfigured(tx, ctx))) {
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Reading documents is not set up for this organisation.');
  }
  const docs = documentDeps(deps);
  const bytes = await docs.store.get(ctx.principal.tenantId as string, String(v.object_key));
  if (!bytes) throw AppError.of('NOT_FOUND', 'The stored file is not available.');

  const outcome = await ocr.recognise(tx, ctx, {
    bytes,
    mimeType: String(v.detected_mime) as OcrMimeType,
    correlationId: ctx.correlationId,
  });
  if (outcome.kind === 'UNKNOWN') {
    throw AppError.of(
      'DEPENDENCY_UNAVAILABLE',
      'The text-reading provider did not answer in time. Try again.',
    );
  }
  if (outcome.kind === 'NOT_READ') {
    if (outcome.reason === 'RATE_LIMITED')
      throw AppError.of('RATE_LIMITED', 'The text-reading provider is busy. Try again later.');
    if (outcome.reason === 'UNREADABLE') {
      throw AppError.of(
        'VALIDATION_ERROR',
        'The text of this file could not be read. Check that it is a clear picture or a PDF.',
        [{ field: 'file', issue: 'UNREADABLE' }],
      );
    }
    throw AppError.of(
      'DEPENDENCY_UNAVAILABLE',
      'Reading documents is not available right now. Try again later.',
    );
  }

  const fields = parseDocumentText(kind, outcome.text);
  if (foundFields(fields).length === 0) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'Nothing could be read from this file. Enter the details by hand.',
      [{ field: 'file', issue: 'NOTHING_READ' }],
    );
  }
  assertMaskedOnly(fields);
  const extractedAt = ctx.now;
  await sql`
    update document_version set extracted = ${JSON.stringify(fields)}::jsonb, extracted_at = ${extractedAt}
     where id = ${String(v.id)} and scan_status = 'CLEAN'`.execute(tx);
  await deps.audit.record(tx, ctx, {
    action: 'document.extracted',
    entityType: 'DOCUMENT_VERSION',
    entityId: String(v.id),
    // The names of the fields found, never their values.
    after: { kind, found: foundFields(fields), provider: outcome.provider },
    permissionUsed: 'document.upload',
  });
  await emit(deps, tx, ctx, 'document.extracted', String(v.doc_id), {
    documentId: v.doc_id,
    versionId: v.id,
    kind,
  });
  return { versionId: String(v.id), kind, fields, extractedAt: extractedAt.toISOString() };
}
