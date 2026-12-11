// MOD-DOC documents (Module 20; API-DOC-001..009, API-PRV-004). Owner: Dev 3. Added 2026-10-19 (additive, Contracts §15).
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

export const DOCUMENT_CATEGORIES = [
  'IDENTITY',
  'ADDRESS',
  'INCOME',
  'BUSINESS',
  'PROPERTY',
  'BANKING',
  'OTHER',
] as const;
export const DOCUMENT_REJECT_REASONS = [
  'ILLEGIBLE',
  'EXPIRED_DOCUMENT',
  'MISMATCH',
  'INCOMPLETE',
  'WRONG_DOCUMENT',
  'OTHER',
] as const;
/** The file types the scanner can verify by signature. */
export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;

/**
 * The result of scanning a file. QUARANTINED: held (not a clean file, for example a type that does not match its bytes). INFECTED: a malware
 * scanner found something (P4-07, additive). PENDING: not scanned yet. Only CLEAN is ever served, shared, reviewed, extracted or sent to a lender.
 */
export const DOCUMENT_SCAN_STATUSES = ['PENDING', 'CLEAN', 'QUARANTINED', 'INFECTED'] as const;
export type DocumentScanStatus = (typeof DOCUMENT_SCAN_STATUSES)[number];
export const DocumentScanStatusSchema = z.enum(DOCUMENT_SCAN_STATUSES);

/**
 * What a machine read from a document (P4-07, additive). A FIXED list per kind, and only masked values: a PAN as ABCDE****F, a name, a bank
 * name and a statement period. Never a date of birth, a full PAN, an Aadhaar number, an account number or a UTR (ADR-4D-10). A value that
 * could not be read is null. The database refuses anything else as well (migration 0134).
 */
export const EXTRACTED_KINDS = ['PAN_CARD', 'BANK_STATEMENT'] as const;
export type ExtractedKind = (typeof EXTRACTED_KINDS)[number];
const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const PanCardFieldsSchema = z
  .object({
    kind: z.literal('PAN_CARD'),
    panMasked: z
      .string()
      .regex(/^[A-Z]{5}\*{4}[A-Z]$/)
      .nullable(),
    holderName: z.string().min(1).max(120).nullable(),
  })
  .strict();
export const BankStatementFieldsSchema = z
  .object({
    kind: z.literal('BANK_STATEMENT'),
    bankName: z.string().min(1).max(80).nullable(),
    holderName: z.string().min(1).max(120).nullable(),
    periodFrom: IsoDay.nullable(),
    periodTo: IsoDay.nullable(),
  })
  .strict();
export const ExtractedFieldsSchema = z.discriminatedUnion('kind', [
  PanCardFieldsSchema,
  BankStatementFieldsSchema,
]);
export type ExtractedFields = z.infer<typeof ExtractedFieldsSchema>;

/** The document type codes whose files are read by the machine, and the kind of fields each gives. */
export const EXTRACTABLE_DOCUMENT_TYPES: Record<string, ExtractedKind> = {
  PAN_CARD: 'PAN_CARD',
  BANK_STATEMENT: 'BANK_STATEMENT',
};

/** The document type code of an Aadhaar card. An Aadhaar file is accepted only as a JPEG or PNG whose first 8 digits were painted out before it was stored. */
export const AADHAAR_DOCUMENT_TYPE = 'AADHAAR_MASKED';

const TypeCode = z.string().regex(/^[A-Z_]{2,40}$/, 'must be an upper-case code');
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'must be a lower-case hex sha256');
const FileName = z
  .string()
  .min(1)
  .max(255)
  .refine((n) => !/[\\/\0]/.test(n), 'must be a plain file name');

/**
 * POST /v1/applications/{id}/documents/digilocker-pulls (P4-07): fetch an issued document from DigiLocker for a customer who gave consent, and
 * register it through the same scan-and-store path as an upload. `authorizationRef` is the customer's DigiLocker authorisation: a secret,
 * never stored and never logged. An Aadhaar document is refused.
 */
export const DigiLockerPullSchema = z.object({
  checklistItemId: z.string().min(1).max(64),
  documentTypeCode: TypeCode,
  documentUri: z
    .string()
    .min(1)
    .max(300)
    .regex(/^[A-Za-z0-9:/._-]+$/, 'must be the document uri DigiLocker issued')
    // A path that climbs is not a uri DigiLocker issued: refused here, before anything is sent.
    .refine((uri) => !uri.includes('..'), 'must be the document uri DigiLocker issued'),
  authorizationRef: z.string().min(8).max(4000),
});
export type DigiLockerPullInput = z.infer<typeof DigiLockerPullSchema>;

// API-DOC-007 / API-DOC-008
export const DocumentTypeSchema = z.object({
  code: TypeCode,
  name: z.string(),
  category: z.enum(DOCUMENT_CATEGORIES),
  allowedMime: z.array(z.string()),
  maxSizeBytes: z.number().int(),
  validityMonths: z.number().int().nullable(),
  sensitivity: z.enum(['S1', 'S2', 'S3']),
  retentionClass: z.string(),
  instructions: z.string().nullable(),
  active: z.boolean(),
  /** Whether a partner may send this type through the partner portal. Off unless a configuration manager approves it. */
  partnerUpload: z.boolean().optional(),
  /** false for the platform defaults a tenant has not customised. */
  custom: z.boolean(),
  version: z.number().int().nullable(),
});
export type DocumentType = z.infer<typeof DocumentTypeSchema>;

export const UpsertDocumentTypeSchema = z.object({
  code: TypeCode,
  name: z.string().min(2).max(120),
  category: z.enum(DOCUMENT_CATEGORIES),
  allowedMime: z.array(z.enum(DOCUMENT_MIME_TYPES)).min(1).optional(),
  maxSizeBytes: z.number().int().min(1024).max(52_428_800).optional(),
  validityMonths: z.number().int().min(1).max(120).nullable().optional(),
  sensitivity: z.enum(['S1', 'S2', 'S3']).optional(),
  retentionClass: z.enum(['R-CFG', 'R-OPS', 'R-LOAN', 'R-FIN', 'R-AUD', 'R-SHORT']).optional(),
  instructions: z.string().max(1000).nullable().optional(),
  active: z.boolean().optional(),
  /** Approves (true) or withdraws (false) the type for partner upload. Left out, the stored approval is kept; a new type starts unapproved. */
  partnerUpload: z.boolean().optional(),
});
export type UpsertDocumentTypeInput = z.infer<typeof UpsertDocumentTypeSchema>;

// API-DOC-001 / API-DOC-002
export const CreateUploadIntentSchema = z.object({
  checklistItemId: z.string().min(1),
  fileName: FileName,
  sizeBytes: z.number().int().positive(),
  mimeType: z.enum(DOCUMENT_MIME_TYPES),
  sha256: Sha256,
});
export type CreateUploadIntentInput = z.infer<typeof CreateUploadIntentSchema>;

export const UploadIntentResponseSchema = z.object({
  uploadIntentId: z.string(),
  method: z.literal('PUT'),
  url: z.string(),
  expiresAt: z.string(),
  requiredHeaders: z.record(z.string(), z.string()),
});
export type UploadIntentResponse = z.infer<typeof UploadIntentResponseSchema>;

export const CompleteUploadResponseSchema = z.object({
  documentId: z.string(),
  versionId: z.string(),
  scanStatus: DocumentScanStatusSchema,
});
export type CompleteUploadResponse = z.infer<typeof CompleteUploadResponseSchema>;

// API-DOC-003
export const DocumentVersionSchema = z.object({
  id: z.string(),
  versionNo: z.number().int(),
  fileName: z.string(),
  sha256: z.string(),
  sizeBytes: z.number().int(),
  detectedMime: z.string(),
  scanStatus: DocumentScanStatusSchema,
  reviewStatus: z.enum(['PENDING', 'ACCEPTED', 'REJECTED', 'SUPERSEDED', 'EXPIRED']),
  /** The masked fields a machine read from the file (P4-07), or null when none were read. Present only on a CLEAN version. */
  extracted: ExtractedFieldsSchema.nullable().optional(),
  extractedAt: z.string().nullable().optional(),
  validUntil: z.string().nullable(),
  uploadedBy: z.string(),
  uploadedVia: z.string(),
  createdAt: z.string(),
});
export type DocumentVersion = z.infer<typeof DocumentVersionSchema>;

export const DocumentResourceSchema = z.object({
  id: z.string(),
  ownerType: z.enum(['APPLICATION', 'PARTY', 'CONNECTOR', 'LENDER_CASE']),
  ownerId: z.string(),
  applicationId: z.string().nullable(),
  checklistItemId: z.string().nullable(),
  documentTypeCode: z.string(),
  status: z.enum(['ACTIVE', 'EXPIRED', 'PURGED']),
  currentVersionId: z.string().nullable(),
  versions: z.array(DocumentVersionSchema),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DocumentResource = z.infer<typeof DocumentResourceSchema>;

// API-DOC-006
export const ReviewDocumentVersionSchema = z
  .object({
    decision: z.enum(['ACCEPT', 'REJECT']),
    reasonCode: z.enum(DOCUMENT_REJECT_REASONS).optional(),
    // F-06 (QA 11 Dec 2026): a review comment is free text, so it never carries a PAN, Aadhaar, account number or date of birth.
    comment: z
      .string()
      .max(1000)
      .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers')
      .optional(),
    validUntil: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .refine((r) => r.decision !== 'REJECT' || r.reasonCode, {
    message: 'A rejection needs a reasonCode',
    path: ['reasonCode'],
  });
export type ReviewDocumentVersionInput = z.infer<typeof ReviewDocumentVersionSchema>;

// API-DOC-004 / API-DOC-005
export const DocumentLinkRequestSchema = z.object({ purpose: z.string().max(200).optional() });
export const DocumentLinkResponseSchema = z.object({ url: z.string(), expiresAt: z.string() });
export type DocumentLinkResponse = z.infer<typeof DocumentLinkResponseSchema>;

// Checklist waiver (API-APP-009) lives with the application; listed here because it moves documents' checklist rows.
export const WaiveChecklistItemSchema = z.object({
  checklistItemId: z.string().min(1),
  status: z.enum(['WAIVED', 'NOT_APPLICABLE']),
  reason: z.string().min(5).max(500),
});
export type WaiveChecklistItemInput = z.infer<typeof WaiveChecklistItemSchema>;
