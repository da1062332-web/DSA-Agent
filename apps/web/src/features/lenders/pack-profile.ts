// Lender pack profile helpers (owner: Dipanshu; task P2-04). Pure: reorder the document type list, check the pattern with the same
// schema the API uses, and preview the file names with the same function the download uses (@dsa/contracts packFileName).
import {
  PackFilenamePatternSchema,
  orderPackDocuments,
  packFileName,
  type PackFilenameToken,
} from '@dsa/contracts';

export interface PackFilenamePreset {
  id: string;
  label: string;
  example: string;
  pattern: string;
}

/** Plain-English presets for how files inside a downloaded ZIP are named. */
export const PACK_FILENAME_PRESETS: readonly PackFilenamePreset[] = [
  {
    id: 'seq_docType',
    label: 'Number + Document type',
    example: '1_PAN.pdf',
    pattern: '{seq}_{docType}',
  },
  {
    id: 'seq_docType_party',
    label: 'Number + Document type + Applicant role',
    example: '1_PAN_Applicant.pdf',
    pattern: '{seq}_{docType}_{party}',
  },
  {
    id: 'seq_party_docType',
    label: 'Number + Applicant role + Document type',
    example: '1_Applicant_PAN.pdf',
    pattern: '{seq}_{party}_{docType}',
  },
  {
    id: 'seq_original',
    label: 'Number + Original file name',
    example: '1_my-scan.pdf',
    pattern: '{seq}_{original}',
  },
];

export const PACK_TOKEN_LABELS: readonly { token: PackFilenameToken; label: string; required?: boolean }[] = [
  { token: 'seq', label: 'Number (1, 2, 3…)', required: true },
  { token: 'docType', label: 'Document type' },
  { token: 'party', label: 'Applicant role' },
  { token: 'original', label: 'Original file name' },
];

export function matchingPreset(pattern: string): PackFilenamePreset | null {
  const trimmed = pattern.trim();
  return PACK_FILENAME_PRESETS.find((p) => p.pattern === trimmed) ?? null;
}

export function describeFilenamePattern(pattern: string): string {
  const preset = matchingPreset(pattern);
  return preset ? `${preset.label} (e.g. ${preset.example})` : 'Custom pattern';
}

/** Appends a token to a custom pattern, inserting '_' when needed so users do not type raw braces. */
export function appendToken(pattern: string, token: PackFilenameToken): string {
  const trimmed = pattern.trimEnd();
  const tag = `{${token}}`;
  if (!trimmed) return tag;
  return /[_\-. ]$/.test(trimmed) ? `${trimmed}${tag}` : `${trimmed}_${tag}`;
}

/** Moves item i one place up (-1) or down (+1); out of range leaves the list as it is. */
export function move<T>(list: readonly T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

export const MAX_PACK_DOCUMENT_ORDER = 60;

/** Toggles a document type code in the ordered list (appends at the end when checked, removes when unchecked). */
export function toggleDocumentOrder(
  order: readonly string[],
  code: string,
  max = MAX_PACK_DOCUMENT_ORDER,
): string[] {
  if (order.includes(code)) return order.filter((c) => c !== code);
  if (order.length >= max) return [...order];
  return [...order, code];
}

/** Appends all missing document type codes up to max, preserving the order of already-selected items. */
export function selectAllDocuments(
  order: readonly string[],
  codes: readonly string[],
  max = MAX_PACK_DOCUMENT_ORDER,
): string[] {
  const out = [...order];
  for (const code of codes) {
    if (out.length >= max) break;
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

/** null when the pattern is valid, else the reason in plain words. */
export function patternError(pattern: string): string | null {
  const r = PackFilenamePatternSchema.safeParse(pattern);
  return r.success ? null : (r.error.issues[0]?.message ?? 'Not a valid pattern.');
}

/** Sample files for the preview: the listed types plus one the lender did not list, as a customer upload. */
export function previewNames(documentOrder: readonly string[], pattern: string): string[] {
  if (patternError(pattern)) return [];
  const sample = [
    { documentTypeCode: 'OTHER', originalFileName: 'extra document.pdf' },
    ...documentOrder.map((code) => ({
      documentTypeCode: code,
      originalFileName: `${code.toLowerCase()} scan.pdf`,
    })),
  ];
  return orderPackDocuments(sample, documentOrder).map((d, i) =>
    packFileName(pattern, {
      seq: i + 1,
      documentTypeCode: d.documentTypeCode,
      party: 'PRIMARY',
      originalFileName: d.originalFileName,
      mimeType: 'application/pdf',
    }),
  );
}
