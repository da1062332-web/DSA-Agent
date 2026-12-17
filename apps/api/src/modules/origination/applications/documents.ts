// MOD-DOC documents (owner: Dev 3; DSA Notion MODULE 20). Built in the 2026-10-19 audit follow-up on M-071.
//   API-DOC-007 GET  /v1/document-types                         any signed-in user (platform defaults + tenant overrides)
//   API-DOC-008 POST /v1/document-types                         config.manage; Idempotency-Key; create or update by code
//   API-DOC-001 POST /v1/documents/upload-intents               document.upload; Idempotency-Key; returns a signed PUT url
//   (signed url) PUT /public/v1/document-uploads/{token}        the bytes; checked against the intent's size and sha256
//   API-DOC-002 POST /v1/upload-intents/{id}/completion         document.upload; scans and registers the version (202)
//   API-DOC-003 GET  /v1/documents/{id}                         document.view; metadata and versions
//   API-DOC-006 POST /v1/document-versions/{id}/reviews         document.review; Idempotency-Key; accept or reject
//   API-DOC-004 POST /v1/document-versions/{id}/view-url        document.view; logged
//   API-DOC-005 POST /v1/document-versions/{id}/download-url    document.download; logged; step-up for S3 documents
//   (signed url) GET /public/v1/document-files/{token}          serves a version while the link is valid
//   API-APP-009 POST /v1/applications/{id}/waivers              document.waive; marks a checklist item WAIVED or NOT_APPLICABLE
//   API-APP-008 POST /v1/applications/{id}/completeness-checks  application.read; the checklist decides completeness
// Documents belong to an application: every call is scoped through the application (out of scope or another tenant: 404).
// Audit and outbox events are written in the same transaction as the change.
import {
  AADHAAR_DOCUMENT_TYPE,
  AppError,
  CreateUploadIntentSchema,
  DocumentLinkRequestSchema,
  ReviewDocumentVersionSchema,
  UpsertDocumentTypeSchema,
  WaiveChecklistItemSchema,
  type AadhaarMaskingPort,
  type DocumentResource,
  type CreateUploadIntentInput,
  type DocumentType,
  type DocumentVersion,
  type ExtractedFields,
  type PermissionCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import express, { type Router } from 'express';
import { sql } from 'kysely';
import crypto from 'node:crypto';
import { rateLimit } from '../../../http/rate-limit';
import { idempotencyKey, requireCtx, sendResource } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { coverAadhaarUpload } from '../document-sharing/aadhaar-upload';
import {
  LocalDocumentStorage,
  MagicByteFileScanner,
  type FileScannerPort,
} from '../document-sharing/storage-port';
import { advanceForChecklistItem, advanceWhenDocumentsComplete, isComplete } from './application-port';
import { partnerDocumentStatus } from '../../partner-view/partner-progress';
import { portalMe } from '../../partner-view/portal-standing';
import { EncryptedDocumentObjectStore } from './document-backends';
import { AUTO_ACCEPT_ACTOR, acceptedAutomatically, autoAcceptsUpload } from './document-auto-accept';
import { applicationScope } from './applications';
import { iso, type Row } from './db';
import {
  FileLinkSigner,
  LocalDocumentObjectStore,
  sha256Hex,
  type DocumentObjectStore,
} from './document-store';

const LINK_TTL_SECONDS = 300;
const UPLOAD_TTL_MINUTES = 15;
/**
 * The largest file an upload intent accepts, and the most bytes the PUT reads. It is within clamd's default stream limit (25 MB), so a
 * larger file could never get a verdict.
 */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Platform defaults for the fixed type codes (PA-10); a tenant row with the same code overrides one. */
export const DEFAULT_TYPES: Omit<DocumentType, 'custom' | 'version'>[] = (
  [
    ['PAN_CARD', 'PAN card', 'IDENTITY', 'S3'],
    ['AADHAAR_MASKED', 'Aadhaar (masked)', 'IDENTITY', 'S3'],
    ['PHOTO', 'Photograph', 'IDENTITY', 'S2'],
    ['SALARY_SLIP', 'Salary slip', 'INCOME', 'S2'],
    ['BANK_STATEMENT', 'Bank statement', 'BANKING', 'S3'],
    ['ITR', 'Income tax return', 'INCOME', 'S2'],
    ['GST_CERT', 'GST certificate', 'BUSINESS', 'S2'],
    ['BUSINESS_PROOF', 'Business proof', 'BUSINESS', 'S2'],
    ['PROPERTY_DOC', 'Property document', 'PROPERTY', 'S2'],
    ['OTHER', 'Other document', 'OTHER', 'S2'],
  ] as const
).map(([code, name, category, sensitivity]) => ({
  code,
  name,
  category,
  allowedMime: ['application/pdf', 'image/jpeg', 'image/png'],
  maxSizeBytes: 10_485_760,
  validityMonths: null,
  sensitivity,
  retentionClass: 'R-LOAN',
  instructions: null,
  active: true,
}));

export interface DocumentDeps {
  /** Scanned, clean files. Read only through paths that require a CLEAN version: signed links. */
  store: DocumentObjectStore;
  /** Uploaded bytes awaiting their verdict. Nothing reads from here except completion, and it is never served. */
  quarantine: DocumentObjectStore;
  signer: FileLinkSigner;
  secret: string;
  scanner: FileScannerPort;
  /** Paints out an Aadhaar number before the picture is stored (P4-07). Without it an Aadhaar upload is refused. */
  aadhaarMasker: AadhaarMaskingPort | undefined;
}

/** The documents dependencies from ApiDeps, or local defaults (development and tests). */
export function documentDeps(deps: ApiDeps): DocumentDeps {
  // A short or empty key would make links forgeable, so only a real secret is used; otherwise a per-process one.
  const secret =
    deps.documentLinkSecret && deps.documentLinkSecret.length >= 32 ? deps.documentLinkSecret : processSecret;
  const store = (deps.documentStore as DocumentObjectStore | undefined) ?? new LocalDocumentObjectStore();
  const quarantine =
    (deps.documentQuarantineStore as DocumentObjectStore | undefined) ??
    new LocalDocumentObjectStore(process.env.DOCUMENT_QUARANTINE_DIR ?? './uploads/documents-quarantine');
  return {
    // Files are encrypted at rest whenever a real secret is configured (AUD-013). A per-process secret would make them
    // unreadable after a restart, so local runs without one keep plain files.
    store: secret === processSecret ? store : new EncryptedDocumentObjectStore(store, secret),
    quarantine: secret === processSecret ? quarantine : new EncryptedDocumentObjectStore(quarantine, secret),
    signer: new FileLinkSigner(secret),
    secret,
    scanner: (deps.documentScanner as FileScannerPort | undefined) ?? new MagicByteFileScanner(),
    aadhaarMasker: deps.aadhaarMasker,
  };
}
// Without a configured secret (unit tests, local runs) links are valid only for this process.
const processSecret = crypto.randomBytes(32).toString('hex');

const toType = (r: Row): DocumentType => ({
  code: String(r.code),
  name: String(r.name),
  category: r.category as DocumentType['category'],
  allowedMime: r.allowed_mime as string[],
  maxSizeBytes: Number(r.max_size_bytes),
  validityMonths: r.validity_months === null ? null : Number(r.validity_months),
  sensitivity: r.sensitivity as DocumentType['sensitivity'],
  retentionClass: String(r.retention_class),
  instructions: (r.instructions as string | null) ?? null,
  active: Boolean(r.active),
  partnerUpload: Boolean(r.partner_upload),
  custom: true,
  version: Number(r.lock_version),
});

export const toVersion = (r: Row): DocumentVersion => ({
  id: String(r.id),
  versionNo: Number(r.version_no),
  fileName: String(r.file_name),
  sha256: String(r.sha256),
  sizeBytes: Number(r.size_bytes),
  detectedMime: String(r.detected_mime),
  scanStatus: r.scan_status as DocumentVersion['scanStatus'],
  reviewStatus: r.review_status as DocumentVersion['reviewStatus'],
  validUntil: r.valid_until ? iso(r.valid_until).slice(0, 10) : null,
  uploadedBy: String(r.uploaded_by),
  uploadedVia: String(r.uploaded_via),
  createdAt: iso(r.created_at),
  // P4-07: the masked fields a machine read from the file; absent before migration 0134 and until a file has been read.
  extracted: (r.extracted as ExtractedFields | null | undefined) ?? null,
  extractedAt: r.extracted_at ? iso(r.extracted_at) : null,
});

export async function typeFor(tx: Tx, code: string): Promise<Omit<DocumentType, 'custom' | 'version'>> {
  const r = await sql<Row>`select * from document_type where code = ${code}`.execute(tx);
  if (r.rows[0]) return toType(r.rows[0]);
  return DEFAULT_TYPES.find((t) => t.code === code) ?? DEFAULT_TYPES.find((t) => t.code === 'OTHER')!;
}

/** The application the caller may act on with `code`; 404 otherwise (never reveals other tenants or scopes). */
export async function scopedApplication(
  tx: Tx,
  ctx: RequestContext,
  code: PermissionCode,
  id: string,
): Promise<Row> {
  const r = await sql<Row>`
    select * from loan_application where id = ${id} and ${applicationScope(ctx, code)}`.execute(tx);
  if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Application not found.');
  return r.rows[0];
}

/** A version and its document, if the caller's `code` scope covers the document's application. */
export async function scopedVersion(tx: Tx, ctx: RequestContext, code: PermissionCode, versionId: string) {
  const r = await sql<Row>`
    select v.*, d.application_id, d.checklist_item_id, d.document_type_code, d.current_version_id, d.id as doc_id
      from document_version v join document d on d.id = v.document_id
     where v.id = ${versionId}`.execute(tx);
  const row = r.rows[0];
  if (!row || !row.application_id) throw AppError.of('NOT_FOUND', 'Document version not found.');
  await scopedApplication(tx, ctx, code, String(row.application_id)).catch(() => {
    throw AppError.of('NOT_FOUND', 'Document version not found.');
  });
  return row;
}

export async function emit(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  type: string,
  subjectId: string,
  data: object,
) {
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload, correlation_id,
                              chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${type}, 1, 'DOCUMENT', ${subjectId},
            ${JSON.stringify(data)}::jsonb, ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
}

/**
 * Whether the configured scanner can give a malware verdict right now. The file-signature check has no readiness method, so it is never
 * ready: it would clear any file with the right first bytes. A check that throws counts as not ready.
 */
export async function malwareScannerReady(deps: ApiDeps): Promise<boolean> {
  const scanner = documentDeps(deps).scanner;
  if (typeof scanner.ready !== 'function') return false;
  try {
    return await scanner.ready();
  } catch {
    return false;
  }
}

/**
 * Every document upload needs a working malware scanner (fail closed, 2026-11-04). Refuses when none is configured, or when it does not
 * answer. Checked before an intent is issued, before a PUT is stored, and before a file is scanned.
 */
export async function assertMalwareScannerReady(deps: ApiDeps): Promise<void> {
  if (!(await malwareScannerReady(deps))) {
    throw AppError.of(
      'DEPENDENCY_UNAVAILABLE',
      'Document uploads are unavailable: the malware scanner is not configured or not responding.',
    );
  }
}

/** A file may be added only while the application is open and the checklist item is still waiting for one. */
export function assertAcceptsDocuments(app: Row, item: Row): void {
  if (['CANCELLED', 'CLOSED', 'REJECTED', 'WITHDRAWN', 'DISBURSED'].includes(String(app.status))) {
    throw AppError.of('INVALID_STATE', `Documents cannot be added while the application is ${app.status}.`);
  }
  // An item the system accepted from a staff upload may take another one, so a wrong file can be replaced (document-auto-accept.ts).
  if (
    ['ACCEPTED', 'WAIVED', 'NOT_APPLICABLE'].includes(String(item.status)) &&
    !acceptedAutomatically(item)
  ) {
    throw AppError.of('INVALID_STATE', `The checklist item is already ${item.status}.`);
  }
}

/**
 * API-DOC-001 for a checklist item the caller may upload to: checks the application and the item, then the type's rules, then records
 * the intent and returns the signed PUT. Shared by staff (/v1) and the connector portal, so both follow the same rules.
 */
export async function issueUploadIntent(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  item: Row,
  app: Row,
  input: CreateUploadIntentInput,
  via: 'STAFF' | 'CONNECTOR',
) {
  const token = crypto.randomBytes(32).toString('base64url');
  assertAcceptsDocuments(app, item);
  const type = await typeFor(tx, String(item.document_type_code));
  if (!type.allowedMime.includes(input.mimeType)) {
    throw AppError.of('VALIDATION_ERROR', `${type.name} accepts ${type.allowedMime.join(', ')}.`, [
      { field: 'mimeType', issue: 'NOT_ALLOWED' },
    ]);
  }
  // An Aadhaar card is covered by painting over a picture. A PDF cannot be covered that way (the text stays under the box), so it is not taken.
  if (
    type.code === AADHAAR_DOCUMENT_TYPE &&
    input.mimeType !== 'image/jpeg' &&
    input.mimeType !== 'image/png'
  ) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'An Aadhaar card is accepted only as a JPEG or PNG photo; its first 8 digits are covered automatically. A PDF cannot be covered, so it is not taken.',
      [{ field: 'mimeType', issue: 'AADHAAR_PDF_NOT_ACCEPTED' }],
    );
  }
  if (input.sizeBytes > type.maxSizeBytes) {
    throw AppError.of('VALIDATION_ERROR', `${type.name} is limited to ${type.maxSizeBytes} bytes.`, [
      { field: 'sizeBytes', issue: 'TOO_LARGE' },
    ]);
  }
  if (input.sizeBytes > MAX_UPLOAD_BYTES) {
    throw AppError.of('VALIDATION_ERROR', `Files are limited to ${MAX_UPLOAD_BYTES} bytes.`, [
      { field: 'sizeBytes', issue: 'TOO_LARGE' },
    ]);
  }
  // No intent, and so no URL, while nothing can scan the file.
  await assertMalwareScannerReady(deps);
  const id = deps.ids.next('upi');
  const expiresAt = new Date(ctx.now.getTime() + UPLOAD_TTL_MINUTES * 60_000);
  await sql`
    insert into upload_intent (id, tenant_id, checklist_item_id, application_id, document_type_code, file_name,
                               size_bytes, mime_type, sha256, token_hash, expires_at, created_by)
    values (${id}, ${ctx.principal.tenantId}, ${input.checklistItemId}, ${String(item.application_id)},
            ${String(item.document_type_code)}, ${input.fileName}, ${input.sizeBytes}, ${input.mimeType},
            ${input.sha256}, ${sha256Hex(token)}, ${expiresAt}, ${ctx.principal.id})`.execute(tx);
  await deps.audit.record(tx, ctx, {
    action: 'document.upload_requested',
    entityType: 'UPLOAD_INTENT',
    entityId: id,
    after: {
      checklistItemId: input.checklistItemId,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      origin: via,
    },
    permissionUsed: 'document.upload',
  });
  return {
    status: 201,
    body: {
      uploadIntentId: id,
      method: 'PUT' as const,
      url: `/public/v1/document-uploads/${token}`,
      expiresAt: expiresAt.toISOString(),
      requiredHeaders: { 'Content-Type': input.mimeType, 'Content-Length': String(input.sizeBytes) },
    },
    resourceRef: id,
  };
}

/**
 * API-DOC-002 for an upload intent the caller may complete: checks the bytes against the declared sha256, scans them and registers
 * the version. A file that is not clean stays as a quarantined version and does not submit the checklist item. Shared by staff and the
 * connector portal; `via` records where the file came from.
 */
export async function completeUploadIntent(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  intent: Row,
  via: 'STAFF' | 'CONNECTOR',
) {
  const docs = documentDeps(deps);
  if (intent.status === 'COMPLETED') {
    const v = (
      await sql<Row>`select scan_status from document_version where id = ${intent.version_id}`.execute(tx)
    ).rows[0];
    return {
      documentId: String(intent.document_id),
      versionId: String(intent.version_id),
      scanStatus: v?.scan_status,
    };
  }
  if (intent.status !== 'UPLOADED') {
    throw AppError.of('INVALID_STATE', 'Nothing has been uploaded for this intent yet.');
  }
  // Fail closed: without a verdict there is no version. The intent stays UPLOADED, so completion can be retried.
  await assertMalwareScannerReady(deps);
  const bytes = await docs.quarantine.get(ctx.principal.tenantId, String(intent.object_key));
  if (!bytes || sha256Hex(bytes) !== intent.sha256) {
    throw AppError.of('VALIDATION_ERROR', 'The stored file does not match the declared sha256.', [
      { field: 'sha256', issue: 'MISMATCH' },
    ]);
  }
  const scan = await docs.scanner.scan(bytes, String(intent.file_name), String(intent.mime_type));
  // INFECTED: a malware scanner found something. QUARANTINED: held for any other reason (a type that does not match its bytes, and so on).
  const scanStatus = scan.clean ? 'CLEAN' : scan.scanStatus === 'INFECTED' ? 'INFECTED' : 'QUARANTINED';
  // Only a clean file leaves quarantine. An infected file stays where no route reads it.
  const objectKey =
    scanStatus === 'CLEAN'
      ? await docs.store.put(ctx.principal.tenantId, `${intent.id}-${intent.sha256}`, bytes)
      : String(intent.object_key);

  const registered = await registerVersion(deps, tx, ctx, {
    checklistItemId: String(intent.checklist_item_id),
    applicationId: String(intent.application_id),
    documentTypeCode: String(intent.document_type_code),
    fileName: String(intent.file_name),
    sha256: String(intent.sha256),
    sizeBytes: bytes.length,
    mimeType: String(intent.mime_type),
    scanStatus,
    objectKey,
    via,
    origin: via,
  });
  await sql`
    update upload_intent set status = 'COMPLETED', document_id = ${registered.documentId}, version_id = ${registered.versionId},
           updated_at = now()
     where id = ${intent.id}`.execute(tx);
  return { documentId: registered.documentId, versionId: registered.versionId, scanStatus };
}

/** A scanned file that becomes the next version of the document of a checklist item. */
export interface VersionToRegister {
  checklistItemId: string;
  applicationId: string;
  documentTypeCode: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
  scanStatus: 'CLEAN' | 'INFECTED' | 'QUARANTINED';
  objectKey: string;
  /** What `document_version.uploaded_via` records. */
  via: 'STAFF' | 'CUSTOMER_LINK' | 'CONNECTOR';
  /** Where the file came from, as the audit trail says it (an upload, the connector portal, DigiLocker). */
  origin: string;
  /** Optional ID to use if no document row exists yet for this checklist item. */
  documentIdIfNew?: string;
}

/**
 * The one place a scanned file becomes a document version, whatever way it arrived (an upload completed by staff, by the connector portal, or
 * a DigiLocker pull): one document per checklist item, the new version supersedes the pending one, only a CLEAN file submits the item. Audit
 * and outbox events are written in the same transaction.
 */
export async function registerVersion(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  v: VersionToRegister,
): Promise<{ documentId: string; versionId: string; versionNo: number }> {
  // One document per checklist item; a new upload becomes its next version and supersedes the previous one.
  let doc = (
    await sql<Row>`select * from document where checklist_item_id = ${v.checklistItemId} for update`.execute(
      tx,
    )
  ).rows[0];
  if (!doc) {
    const item = (
      await sql<Row>`select party_id from checklist_item where id = ${v.checklistItemId}`.execute(tx)
    ).rows[0]!;
    doc = (
      await sql<Row>`
        insert into document (id, tenant_id, owner_type, owner_id, application_id, checklist_item_id, document_type_code,
                              created_by, updated_by)
        values (${v.documentIdIfNew ?? deps.ids.next('doc')}, ${ctx.principal.tenantId}, 'PARTY', ${String(item.party_id)},
                ${v.applicationId}, ${v.checklistItemId},
                ${v.documentTypeCode}, ${ctx.principal.id}, ${ctx.principal.id})
        returning *`.execute(tx)
    ).rows[0]!;
  }
  const next = (
    await sql<{
      n: number;
    }>`select coalesce(max(version_no), 0) + 1 as n from document_version where document_id = ${doc.id}`.execute(
      tx,
    )
  ).rows[0]!.n;
  // A version the system accepted from a staff upload is superseded too, when its item takes a replacement (document-auto-accept.ts).
  await sql`
    update document_version set review_status = 'SUPERSEDED'
     where document_id = ${doc.id} and review_status in ('PENDING', 'ACCEPTED')`.execute(tx);
  // A staff upload that scans clean is accepted by rule unless the tenant switched that off (document.autoAcceptStaffUploads).
  const autoAccepted =
    autoAcceptsUpload(v) && ((await deps.documentSettingsPort?.autoAcceptStaffUploads(tx, ctx)) ?? true);
  const versionId = deps.ids.next('dvr');
  await sql`
    insert into document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes,
                                  detected_mime, scan_status, review_status, uploaded_by, uploaded_via)
    values (${versionId}, ${ctx.principal.tenantId}, ${String(doc.id)}, ${Number(next)}, ${v.objectKey},
            ${v.fileName}, ${v.sha256}, ${v.sizeBytes}, ${v.mimeType},
            ${v.scanStatus}, ${autoAccepted ? 'ACCEPTED' : 'PENDING'}, ${ctx.principal.id}, ${v.via})`.execute(
    tx,
  );
  await sql`update document set current_version_id = ${versionId}, updated_by = ${ctx.principal.id} where id = ${doc.id}`.execute(
    tx,
  );
  if (v.scanStatus === 'CLEAN') {
    if (autoAccepted) {
      await sql`
        update checklist_item set status = 'ACCEPTED', document_id = ${String(doc.id)}, reviewed_by = ${AUTO_ACCEPT_ACTOR},
               reviewed_at = ${ctx.now}, reject_reason = null, updated_by = ${ctx.principal.id}
         where id = ${v.checklistItemId}`.execute(tx);
    } else {
      await sql`
        update checklist_item set status = 'SUBMITTED', document_id = ${String(doc.id)}, reviewed_by = null,
               reviewed_at = null, reject_reason = null, updated_by = ${ctx.principal.id}
         where id = ${v.checklistItemId}`.execute(tx);
    }
  }
  await deps.audit.record(tx, ctx, {
    action: 'document.uploaded',
    entityType: 'DOCUMENT',
    entityId: String(doc.id),
    after: {
      versionId,
      versionNo: Number(next),
      scanStatus: v.scanStatus,
      documentTypeCode: v.documentTypeCode,
      origin: v.origin,
    },
    permissionUsed: 'document.upload',
  });
  await emit(deps, tx, ctx, 'document.uploaded', String(doc.id), { documentId: doc.id, versionId });
  await emit(deps, tx, ctx, 'document.scanned', String(doc.id), {
    documentId: doc.id,
    versionId,
    scanStatus: v.scanStatus,
    // For the notification subscriber: a clean file waiting for a reviewer is told to the people who review documents.
    reviewStatus: autoAccepted ? 'ACCEPTED' : 'PENDING',
    applicationId: v.applicationId,
    uploadedByUserId: ctx.principal.id,
  });
  if (autoAccepted) {
    // The acceptance is the system's, by rule, so it has its own audit action: the uploader is the actor, nobody else reviewed it.
    await deps.audit.record(tx, ctx, {
      action: 'document.auto_accepted',
      entityType: 'DOCUMENT_VERSION',
      entityId: versionId,
      after: { decision: 'ACCEPT', rule: 'STAFF_UPLOAD', checklistItemId: v.checklistItemId },
      permissionUsed: 'document.upload',
    });
    await emit(deps, tx, ctx, 'document.reviewed', String(doc.id), {
      documentId: doc.id,
      versionId,
      decision: 'ACCEPT',
      automatic: true,
    });
    // As after a person's acceptance: the last mandatory document moves a DOCUMENTS_PENDING file to UNDER_REVIEW.
    await advanceForChecklistItem(tx, ctx, deps, v.checklistItemId);
  }
  return { documentId: String(doc.id), versionId, versionNo: Number(next) };
}

/**
 * Promotes a legacy customer-link upload row (`uploaded_document`) into `document` + `document_version` on first access
 * so existing uploads can be viewed, downloaded, and reviewed immediately.
 */
async function promoteUploadedDocumentIfMissing(
  deps: ApiDeps,
  docs: DocumentDeps,
  tx: Tx,
  ctx: RequestContext,
  documentId: string,
): Promise<Row | null> {
  const uploaded = (
    await sql<Row>`select * from uploaded_document where id = ${documentId} for update`.execute(tx)
  ).rows[0];
  if (!uploaded || !uploaded.application_id) return null;
  await scopedApplication(tx, ctx, 'document.view', String(uploaded.application_id)).catch(() => {
    throw AppError.of('NOT_FOUND', 'Document not found.');
  });

  const checklistItemId = (uploaded.checklist_item_id as string | null) ?? null;
  const item = checklistItemId
    ? (
        await sql<Row>`select id, party_id, document_type_code from checklist_item where id = ${checklistItemId}`.execute(
          tx,
        )
      ).rows[0]
    : undefined;

  let doc = checklistItemId
    ? (
        await sql<Row>`select * from document where checklist_item_id = ${checklistItemId} for update`.execute(
          tx,
        )
      ).rows[0]
    : undefined;

  if (!doc) {
    doc = (
      await sql<Row>`
        insert into document (id, tenant_id, owner_type, owner_id, application_id, checklist_item_id, document_type_code,
                              created_by, updated_by)
        values (${String(uploaded.id)}, ${ctx.principal.tenantId}, ${item ? 'PARTY' : 'APPLICATION'},
                ${item ? String(item.party_id) : String(uploaded.application_id)},
                ${String(uploaded.application_id)}, ${checklistItemId},
                ${item ? String(item.document_type_code) : 'OTHER'},
                ${String(uploaded.created_by)}, ${String(uploaded.updated_by)})
        returning *`.execute(tx)
    ).rows[0]!;
  }

  const sha = String(uploaded.sha256_hash ?? '')
    .trim()
    .toLowerCase();
  const safeSha = /^[0-9a-f]{64}$/.test(sha) ? sha : '0'.repeat(64);
  const storeReader = deps.customerUploadStore ?? new LocalDocumentStorage();
  const bytes = await storeReader.get(ctx.principal.tenantId, String(uploaded.storage_path));
  const objectKey = bytes
    ? await docs.store.put(ctx.principal.tenantId, `${String(uploaded.id)}-${safeSha}`, bytes)
    : String(uploaded.storage_path);

  const next = (
    await sql<{ n: number }>`select coalesce(max(version_no), 0) + 1 as n from document_version where document_id = ${doc.id}`.execute(
      tx,
    )
  ).rows[0]!.n;
  const scanStatus = String(uploaded.scan_status) === 'INFECTED' ? 'QUARANTINED' : String(uploaded.scan_status);
  const versionId = deps.ids.next('dvr');
  await sql`
    insert into document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes,
                                  detected_mime, scan_status, review_status, uploaded_by, uploaded_via)
    values (${versionId}, ${ctx.principal.tenantId}, ${String(doc.id)}, ${Number(next)}, ${objectKey},
            ${String(uploaded.file_name).slice(0, 255)}, ${safeSha}, ${Number(uploaded.file_size_bytes)},
            ${String(uploaded.mime_type)}, ${scanStatus}, 'PENDING', ${String(uploaded.created_by)}, 'CUSTOMER_LINK')`.execute(
    tx,
  );
  doc = (
    await sql<Row>`
      update document set current_version_id = ${versionId}, updated_by = ${ctx.principal.id}
       where id = ${doc.id}
      returning *`.execute(tx)
  ).rows[0]!;
  if (checklistItemId) {
    await sql`
      update checklist_item set document_id = ${String(doc.id)}, updated_by = ${ctx.principal.id}
       where id = ${checklistItemId}`.execute(tx);
  }
  return doc;
}

export function registerDocumentRoutes(router: Router, deps: ApiDeps): void {
  const docs = documentDeps(deps);

  // ---- API-DOC-007 / 008: document types ------------------------------------------------------------------------------
  router.get('/document-types', async (req, res) => {
    const ctx = requireCtx(req);
    const rows = await deps.txRunner.withTenantTx(ctx, async (tx) =>
      (await sql<Row>`select * from document_type order by code`.execute(tx)).rows.map(toType),
    );
    const own = new Set(rows.map((t) => t.code));
    const data = [
      ...rows,
      ...DEFAULT_TYPES.filter((t) => !own.has(t.code)).map((t) => ({ ...t, custom: false, version: null })),
    ].sort((a, b) => a.code.localeCompare(b.code));
    res.json({ data, meta: { nextCursor: null, limit: data.length } });
  });

  router.post('/document-types', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'config.manage');
    const key = idempotencyKey(req);
    const input = UpsertDocumentTypeSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(tx, ctx, { key, method: 'POST', path: '/v1/document-types', body: input }, async () => {
        const base = DEFAULT_TYPES.find((t) => t.code === input.code);
        const existing = (
          await sql<Row>`select * from document_type where code = ${input.code} for update`.execute(tx)
        ).rows[0];
        const merged = {
          allowedMime: input.allowedMime ??
            (existing ? (existing.allowed_mime as string[]) : base?.allowedMime) ?? ['application/pdf'],
          maxSizeBytes: input.maxSizeBytes ?? (existing ? Number(existing.max_size_bytes) : 10_485_760),
          validityMonths:
            input.validityMonths !== undefined ? input.validityMonths : (existing?.validity_months ?? null),
          sensitivity: input.sensitivity ?? (existing?.sensitivity as string) ?? base?.sensitivity ?? 'S2',
          retentionClass: input.retentionClass ?? (existing?.retention_class as string) ?? 'R-LOAN',
          instructions:
            input.instructions !== undefined ? input.instructions : (existing?.instructions ?? null),
          active: input.active ?? (existing ? Boolean(existing.active) : true),
          partnerUpload: input.partnerUpload ?? (existing ? Boolean(existing.partner_upload) : false),
        };
        const row = existing
          ? (
              await sql<Row>`
                update document_type set name = ${input.name}, category = ${input.category},
                       allowed_mime = ${merged.allowedMime}::text[], max_size_bytes = ${merged.maxSizeBytes},
                       validity_months = ${merged.validityMonths}, sensitivity = ${merged.sensitivity},
                       retention_class = ${merged.retentionClass}, instructions = ${merged.instructions},
                       active = ${merged.active}, partner_upload = ${merged.partnerUpload}, updated_by = ${ctx.principal.id}
                 where id = ${existing.id} returning *`.execute(tx)
            ).rows[0]!
          : (
              await sql<Row>`
                insert into document_type (id, tenant_id, code, name, category, allowed_mime, max_size_bytes, validity_months,
                                           sensitivity, retention_class, instructions, active, partner_upload, created_by, updated_by)
                values (${deps.ids.next('dtp')}, ${ctx.principal.tenantId}, ${input.code}, ${input.name}, ${input.category},
                        ${merged.allowedMime}::text[], ${merged.maxSizeBytes}, ${merged.validityMonths}, ${merged.sensitivity},
                        ${merged.retentionClass}, ${merged.instructions}, ${merged.active}, ${merged.partnerUpload}, ${ctx.principal.id},
                        ${ctx.principal.id})
                returning *`.execute(tx)
            ).rows[0]!;
        await deps.audit.record(tx, ctx, {
          action: existing ? 'document_type.updated' : 'document_type.created',
          entityType: 'DOCUMENT_TYPE',
          entityId: String(row.id),
          after: {
            code: input.code,
            category: input.category,
            sensitivity: merged.sensitivity,
            active: merged.active,
            partnerUpload: merged.partnerUpload,
          },
          permissionUsed: 'config.manage',
        });
        return { status: existing ? 200 : 201, body: toType(row), resourceRef: String(row.id) };
      }),
    );
    if (result.body.version !== null) res.set('ETag', `"${result.body.version}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // ---- API-DOC-001: upload intent ---------------------------------------------------------------------------------------
  router.post('/documents/upload-intents', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.upload');
    const key = idempotencyKey(req);
    const input = CreateUploadIntentSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/v1/documents/upload-intents', body: input },
        async () => {
          const item = (
            await sql<Row>`select * from checklist_item where id = ${input.checklistItemId}`.execute(tx)
          ).rows[0];
          if (!item) throw AppError.of('NOT_FOUND', 'Checklist item not found.');
          const app = await scopedApplication(tx, ctx, 'document.upload', String(item.application_id)).catch(
            () => {
              throw AppError.of('NOT_FOUND', 'Checklist item not found.');
            },
          );
          return issueUploadIntent(deps, tx, ctx, item, app, input, 'STAFF');
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // ---- API-DOC-002: completion ------------------------------------------------------------------------------------------
  router.post('/upload-intents/:id/completion', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.upload');
    const result = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const intent = (
        await sql<Row>`select * from upload_intent where id = ${req.params.id} for update`.execute(tx)
      ).rows[0];
      if (!intent) throw AppError.of('NOT_FOUND', 'Upload intent not found.');
      await scopedApplication(tx, ctx, 'document.upload', String(intent.application_id)).catch(() => {
        throw AppError.of('NOT_FOUND', 'Upload intent not found.');
      });
      return completeUploadIntent(deps, tx, ctx, intent, 'STAFF');
    });
    res.status(202).json(result);
  });

  // ---- API-DOC-003: read ------------------------------------------------------------------------------------------------
  router.get('/documents/:id', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.view');
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      let doc = (await sql<Row>`select * from document where id = ${req.params.id}`.execute(tx)).rows[0];
      if (!doc) {
        doc = (await promoteUploadedDocumentIfMissing(deps, docs, tx, ctx, req.params.id)) ?? undefined;
      }
      if (!doc || !doc.application_id) throw AppError.of('NOT_FOUND', 'Document not found.');
      await scopedApplication(tx, ctx, 'document.view', String(doc.application_id)).catch(() => {
        throw AppError.of('NOT_FOUND', 'Document not found.');
      });
      const versions = (
        await sql<Row>`select * from document_version where document_id = ${doc.id} order by version_no desc`.execute(
          tx,
        )
      ).rows.map(toVersion);
      const resource: DocumentResource = {
        id: String(doc.id),
        ownerType: doc.owner_type as DocumentResource['ownerType'],
        ownerId: String(doc.owner_id),
        applicationId: (doc.application_id as string | null) ?? null,
        checklistItemId: (doc.checklist_item_id as string | null) ?? null,
        documentTypeCode: String(doc.document_type_code),
        status: doc.status as DocumentResource['status'],
        currentVersionId: (doc.current_version_id as string | null) ?? null,
        versions,
        version: Number(doc.lock_version),
        createdAt: iso(doc.created_at),
        updatedAt: iso(doc.updated_at),
      };
      return resource;
    });
    sendResource(res, 200, body);
  });

  // ---- API-DOC-006: review ----------------------------------------------------------------------------------------------
  router.post('/document-versions/:id/reviews', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.review');
    const key = idempotencyKey(req);
    const input = ReviewDocumentVersionSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/document-versions/${req.params.id}/reviews`, body: input },
        async () => {
          const v = await scopedVersion(tx, ctx, 'document.review', req.params.id);
          if (v.scan_status !== 'CLEAN') {
            throw AppError.of(
              'DOCUMENT_QUARANTINED',
              'A version that did not pass the scan cannot be reviewed.',
            );
          }
          if (v.id !== v.current_version_id || v.review_status !== 'PENDING') {
            throw AppError.of(
              'INVALID_STATE',
              `This version is ${v.review_status} and cannot be reviewed again.`,
            );
          }
          const accepted = input.decision === 'ACCEPT';
          // Maker-checker (SOD): whoever uploaded a version cannot also accept it. Rejecting one's own upload is allowed (it only sends
          // the item back). A customer, connector or partner upload was never by a staff reviewer, so this never blocks those.
          if (accepted && String(v.uploaded_by) === ctx.principal.id) {
            throw AppError.of(
              'SOD_VIOLATION',
              'You uploaded this document, so another person must accept it.',
              [{ field: 'decision', issue: 'UPLOADER_CANNOT_ACCEPT' }],
            );
          }
          await sql`
            insert into document_review (id, tenant_id, version_id, decision, reason_code, comment, valid_until, reviewer_id)
            values (${deps.ids.next('drv')}, ${ctx.principal.tenantId}, ${String(v.id)}, ${input.decision},
                    ${input.reasonCode ?? null}, ${input.comment ?? null}, ${input.validUntil ?? null},
                    ${ctx.principal.id})`.execute(tx);
          await sql`
            update document_version set review_status = ${accepted ? 'ACCEPTED' : 'REJECTED'},
                   valid_until = ${input.validUntil ?? null}
             where id = ${String(v.id)}`.execute(tx);
          if (v.checklist_item_id) {
            await sql`
              update checklist_item set status = ${accepted ? 'ACCEPTED' : 'REJECTED'},
                     reject_reason = ${accepted ? null : (input.reasonCode ?? 'OTHER')},
                     reviewed_by = ${ctx.principal.id}, reviewed_at = ${ctx.now}, updated_by = ${ctx.principal.id}
               where id = ${String(v.checklist_item_id)}`.execute(tx);
          }
          await deps.audit.record(tx, ctx, {
            action: 'document.reviewed',
            entityType: 'DOCUMENT_VERSION',
            entityId: String(v.id),
            after: { decision: input.decision, reasonCode: input.reasonCode ?? null },
            permissionUsed: 'document.review',
          });
          await emit(deps, tx, ctx, 'document.reviewed', String(v.doc_id), {
            documentId: v.doc_id,
            versionId: v.id,
            decision: input.decision,
          });
          // The last mandatory document being accepted moves a DOCUMENTS_PENDING file to UNDER_REVIEW (see application-port.ts).
          if (accepted && v.checklist_item_id) {
            await advanceForChecklistItem(tx, ctx, deps, String(v.checklist_item_id));
          }
          const updated = (
            await sql<Row>`select * from document_version where id = ${String(v.id)}`.execute(tx)
          ).rows[0]!;
          return { status: 200, body: toVersion(updated), resourceRef: String(v.id) };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // ---- API-DOC-004 / 005: short-lived links (every issue is logged) -----------------------------------------------------
  const issueLink =
    (disposition: 'inline' | 'attachment', code: PermissionCode): express.RequestHandler =>
    async (req, res) => {
      const ctx = requireCtx(req);
      deps.authz.requirePermission(ctx, code);
      const { purpose } = DocumentLinkRequestSchema.parse(req.body ?? {});
      const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
        const v = await scopedVersion(tx, ctx, code, req.params.id as string);
        if (v.scan_status !== 'CLEAN') {
          throw AppError.of(
            'DOCUMENT_QUARANTINED',
            'This version did not pass the scan and cannot be opened.',
          );
        }
        if (v.purged_at) throw AppError.of('INVALID_STATE', 'This version has been purged.');
        const type = await typeFor(tx, String(v.document_type_code));
        // S3 documents need a recent step-up to download (SUB-DOC.07).
        if (disposition === 'attachment' && type.sensitivity === 'S3') deps.authz.requireStepUp(ctx);
        await sql`
          insert into document_access_log (id, tenant_id, version_id, action, principal_id, purpose, ip)
          values (${deps.ids.next('dal')}, ${ctx.principal.tenantId}, ${String(v.id)},
                  ${disposition === 'inline' ? 'VIEW' : 'DOWNLOAD'}, ${ctx.principal.id}, ${purpose ?? null},
                  ${ctx.ip ?? null}::inet)`.execute(tx);
        const exp = Math.floor(ctx.now.getTime() / 1000) + LINK_TTL_SECONDS;
        const token = docs.signer.sign({
          t: ctx.principal.tenantId,
          k: 'v',
          i: String(v.id),
          d: disposition,
          e: exp,
        });
        return { url: `/public/v1/document-files/${token}`, expiresAt: new Date(exp * 1000).toISOString() };
      });
      res.json(body);
    };
  router.post('/document-versions/:id/view-url', issueLink('inline', 'document.view'));
  router.post('/document-versions/:id/download-url', issueLink('attachment', 'document.download'));

  // ---- API-APP-009: waivers / API-APP-008: completeness check -----------------------------------------------------------
  router.post('/applications/:id/waivers', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.waive');
    const key = idempotencyKey(req);
    const input = WaiveChecklistItemSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/applications/${req.params.id}/waivers`, body: input },
        async () => {
          await scopedApplication(tx, ctx, 'document.waive', req.params.id);
          const item = (
            await sql<Row>`select * from checklist_item where id = ${input.checklistItemId} and application_id = ${req.params.id}
                          for update`.execute(tx)
          ).rows[0];
          if (!item) throw AppError.of('NOT_FOUND', 'Checklist item not found.');
          if (item.status === 'ACCEPTED')
            throw AppError.of('INVALID_STATE', 'An accepted document cannot be marked not needed.');
          const updated = (
            await sql<Row>`
            update checklist_item set status = ${input.status}, attestation_note = ${input.reason},
                   updated_by = ${ctx.principal.id}
             where id = ${input.checklistItemId} returning *`.execute(tx)
          ).rows[0]!;
          await deps.audit.record(tx, ctx, {
            action: 'checklist.waived',
            entityType: 'CHECKLIST_ITEM',
            entityId: input.checklistItemId,
            before: { status: item.status },
            after: { status: input.status },
            reason: input.reason,
            permissionUsed: 'document.waive',
          });
          await emit(deps, tx, ctx, 'checklist.changed', req.params.id, {
            applicationId: req.params.id,
            waived: input.checklistItemId,
          });
          // A waiver can complete the checklist too.
          await advanceWhenDocumentsComplete(tx, ctx, deps, String(req.params.id));
          return {
            status: 200,
            body: {
              checklistItemId: String(updated.id),
              status: String(updated.status),
              version: Number(updated.lock_version),
            },
            resourceRef: input.checklistItemId,
          };
        },
      ),
    );
    sendResource(res, result.status, result.body, result.replayed);
  });

  router.post('/applications/:id/completeness-checks', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.read');
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await scopedApplication(tx, ctx, 'application.read', req.params.id);
      const items = (
        await sql<Row>`select id, document_type_code, mandatory, status from checklist_item where application_id = ${req.params.id}`.execute(
          tx,
        )
      ).rows;
      const outstanding = items.filter(
        (i) => Boolean(i.mandatory) && !['ACCEPTED', 'WAIVED', 'NOT_APPLICABLE'].includes(String(i.status)),
      );
      const complete = isComplete(
        items.map((i) => ({ mandatory: Boolean(i.mandatory), status: i.status as never })),
      );
      await sql`
        update loan_application set last_completeness_result = ${complete ? 'COMPLETE' : 'INCOMPLETE'},
               updated_by = ${ctx.principal.id}
         where id = ${req.params.id}`.execute(tx);
      return {
        result: complete ? 'COMPLETE' : 'INCOMPLETE',
        reasons:
          items.length === 0
            ? [{ code: 'NO_CHECKLIST', text: 'The checklist has not been generated (T-APP-01).' }]
            : outstanding.map((i) => ({
                code: 'DOCUMENT_OUTSTANDING',
                text: `${i.document_type_code} is ${i.status}`,
                checklistItemId: i.id,
              })),
      };
    });
    res.json(body);
  });
}

// ---- unauthenticated routes reached by signed links -------------------------------------------------------------------
const serviceCtx = (tenantId: string, correlationId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:document-links',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId,
  now: new Date(),
});

/** The connector behind a portal login. Any other login is refused with the message for its state (partner-view/portal-standing.ts). */
async function activeConnectorOf(tx: Tx, ctx: RequestContext): Promise<string> {
  return (await portalMe(tx, ctx)).connectorId;
}

/** The application of one of a connector's referrals. Any other referral is not found, so no other connector's data is confirmed. */
async function ownedApplication(tx: Tx, connectorId: string, leadId: string): Promise<Row> {
  const r = await sql<Row>`
    select la.* from loan_application la join lead l on l.tenant_id = la.tenant_id and l.id = la.lead_id
     where la.lead_id = ${leadId} and l.connector_id = ${connectorId}`.execute(tx);
  if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Referral not found.');
  return r.rows[0];
}

/**
 * Partner document upload (API-CPT-008), mounted under /portal/v1. The bytes follow the same token-scoped PUT as staff uploads. Only a
 * document type approved for partners (document_type.partner_upload) and a working malware scanner are accepted. No route returns a
 * file to a partner.
 */
export function createPartnerUploadRouter(deps: ApiDeps): Router {
  const router = express.Router();

  // The document requests of one of my referrals that are approved for partners, with the partner's status for each. Only approved types
  // appear. The reason a document was rejected is internal and is not returned: the partner is told to send it again.
  router.get('/referrals/:leadId/documents', async (req, res) => {
    const ctx = requireCtx(req);
    const leadId = String(req.params.leadId);
    const data = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const connectorId = await activeConnectorOf(tx, ctx);
      // A new referral has no application yet, so it has no checklist. That is not "not found": the referral is the partner's own, and the
      // answer is an empty list that says why. A referral that is not the partner's is still not found.
      const owned =
        await sql<Row>`select id from lead where id = ${leadId} and connector_id = ${connectorId}`.execute(
          tx,
        );
      if (!owned.rows[0]) throw AppError.of('NOT_FOUND', 'Referral not found.');
      const application = await sql<Row>`select * from loan_application where lead_id = ${leadId}`.execute(
        tx,
      );
      const app = application.rows[0];
      if (!app)
        return { uploadAvailable: false, unavailableReason: 'NO_APPLICATION_YET' as const, items: [] };
      const rows = (
        await sql<Row>`
          select c.id, c.status, t.name, t.allowed_mime, t.max_size_bytes
            from checklist_item c join document_type t on t.code = c.document_type_code
           where c.application_id = ${String(app.id)} and t.partner_upload = true
           order by c.ordinal, c.id`.execute(tx)
      ).rows;
      const closed = ['CANCELLED', 'CLOSED', 'REJECTED', 'WITHDRAWN', 'DISBURSED'].includes(
        String(app.status),
      );
      const unavailableReason =
        rows.length === 0
          ? 'NO_APPROVED_TYPES'
          : closed
            ? 'APPLICATION_CLOSED'
            : (await malwareScannerReady(deps))
              ? null
              : 'SCANNER_UNAVAILABLE';
      return {
        uploadAvailable: unavailableReason === null,
        unavailableReason,
        items: rows.map((r) => {
          const status = partnerDocumentStatus(String(r.status));
          return {
            checklistItemId: String(r.id),
            documentName: String(r.name),
            allowedMime: r.allowed_mime as string[],
            maxSizeBytes: Number(r.max_size_bytes),
            status,
            actionRequired: status === 'NOT_SUBMITTED' || status === 'ACTION_REQUIRED',
          };
        }),
      };
    });
    res.json(data);
  });

  router.post('/referrals/:leadId/documents/upload-intents', async (req, res) => {
    const ctx = requireCtx(req);
    const key = idempotencyKey(req);
    const input = CreateUploadIntentSchema.parse(req.body);
    const leadId = String(req.params.leadId);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        {
          key,
          method: 'POST',
          path: '/portal/v1/referrals/documents/upload-intents',
          body: { leadId, ...input },
        },
        async () => {
          const connectorId = await activeConnectorOf(tx, ctx);
          const app = await ownedApplication(tx, connectorId, leadId);
          const item = (
            await sql<Row>`select * from checklist_item where id = ${input.checklistItemId} and application_id = ${String(app.id)}`.execute(
              tx,
            )
          ).rows[0];
          if (!item) throw AppError.of('NOT_FOUND', 'Checklist item not found.');
          const type =
            await sql<Row>`select partner_upload from document_type where code = ${String(item.document_type_code)}`.execute(
              tx,
            );
          if (!type.rows[0]?.partner_upload) {
            throw AppError.of('FORBIDDEN', 'This document is not requested through the partner portal.');
          }
          // The malware-scanner check is inside issueUploadIntent, the same for staff and partners.
          return issueUploadIntent(deps, tx, ctx, item, app, input, 'CONNECTOR');
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // Completes an upload the caller started. The file is scanned here. The partner learns only whether it was accepted.
  router.post('/upload-intents/:id/completion', async (req, res) => {
    const ctx = requireCtx(req);
    const result = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const connectorId = await activeConnectorOf(tx, ctx);
      const intent = (
        await sql<Row>`select * from upload_intent where id = ${String(req.params.id)} and created_by = ${ctx.principal.id} for update`.execute(
          tx,
        )
      ).rows[0];
      if (!intent) throw AppError.of('NOT_FOUND', 'Upload intent not found.');
      const owned = await sql`
        select 1 from loan_application la join lead l on l.tenant_id = la.tenant_id and l.id = la.lead_id
         where la.id = ${String(intent.application_id)} and l.connector_id = ${connectorId}`.execute(tx);
      if (!owned.rows.length) throw AppError.of('NOT_FOUND', 'Upload intent not found.');
      const done = await completeUploadIntent(deps, tx, ctx, intent, 'CONNECTOR');
      return {
        uploadIntentId: String(req.params.id),
        status: done.scanStatus === 'CLEAN' ? 'ACCEPTED' : 'NOT_ACCEPTED',
      };
    });
    res.status(202).json(result);
  });

  return router;
}

/** The covered picture of an Aadhaar upload (the one rule is in document-sharing/aadhaar-upload.ts): nothing is stored unless it comes back. */
function maskedAadhaar(docs: DocumentDeps, intent: Row, bytes: Buffer): Promise<Buffer> {
  return coverAadhaarUpload({
    masker: docs.aadhaarMasker,
    scanner: docs.scanner,
    bytes,
    mimeType: String(intent.mime_type),
    fileName: String(intent.file_name),
  });
}

export function createPublicDocumentRouter(deps: ApiDeps): Router {
  const router = express.Router();
  const docs = documentDeps(deps);

  // The upload target of API-DOC-001: the raw bytes, which must match the intent's size and sha256.
  router.put(
    '/document-uploads/:token',
    // Each call can carry up to MAX_UPLOAD_BYTES and needs no login, so it has a tighter limit than the rest of the public API.
    rateLimit({ perMinute: 30 }),
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
    async (req, res, next) => {
      try {
        const tokenHash = sha256Hex(String(req.params.token));
        const found = await deps.txRunner.withTenantTx(
          serviceCtx('PUBLIC', req.correlationId),
          async (tx) =>
            (
              await sql<{
                tenant_id: string;
                id: string;
              }>`select * from app.resolve_upload_intent(${tokenHash})`.execute(tx)
            ).rows[0],
        );
        if (!found) throw AppError.of('NOT_FOUND', 'Upload link not found.');
        const ctx = serviceCtx(found.tenant_id, req.correlationId);
        const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        await deps.txRunner.withTenantTx(ctx, async (tx) => {
          const intent = (
            await sql<Row>`select * from upload_intent where id = ${found.id} for update`.execute(tx)
          ).rows[0]!;
          if (intent.status !== 'PENDING')
            throw AppError.of('INVALID_STATE', 'This upload link has already been used.');
          if (new Date(String(intent.expires_at)) <= ctx.now)
            throw AppError.of('LINK_EXPIRED', 'This upload link has expired.');
          if (bytes.length !== Number(intent.size_bytes) || sha256Hex(bytes) !== intent.sha256) {
            throw AppError.of('VALIDATION_ERROR', 'The file does not match the declared size and sha256.', [
              { field: 'body', issue: 'MISMATCH' },
            ]);
          }
          // Fail closed: no bytes are stored while nothing can scan them.
          await assertMalwareScannerReady(deps);
          // An Aadhaar picture is covered BEFORE it is stored, so a readable number never reaches the quarantine or the store. The original
          // is scanned in memory first: a file that fails the scan is refused outright and kept nowhere, because a held copy would be unmasked.
          let stored = bytes;
          if (String(intent.document_type_code) === AADHAAR_DOCUMENT_TYPE) {
            stored = await maskedAadhaar(docs, intent, bytes);
          }
          const storedSha = sha256Hex(stored);
          // The bytes go to quarantine, not to the store that serves files. Completion scans them and only a clean file is promoted.
          const objectKey = await docs.quarantine.put(found.tenant_id, `${intent.id}-${storedSha}`, stored);
          // What the intent now declares is what was stored (the covered picture, for an Aadhaar card), so completion checks the stored file.
          await sql`update upload_intent set status = 'UPLOADED', object_key = ${objectKey}, sha256 = ${storedSha},
                            size_bytes = ${stored.length}, updated_at = now() where id = ${intent.id}`.execute(
            tx,
          );
        });
        res.status(204).end();
      } catch (err) {
        next(err);
      }
    },
  );

  // The target of API-DOC-004/005 links.
  router.get('/document-files/:token', async (req, res, next) => {
    try {
      const claims = docs.signer.verify(String(req.params.token), Math.floor(Date.now() / 1000));
      if (!claims) throw AppError.of('LINK_EXPIRED', 'This link is invalid or has expired.');
      const ctx = serviceCtx(claims.t, req.correlationId);
      const file = await deps.txRunner.withTenantTx(ctx, async (tx) => {
        if (claims.k === 'v') {
          const v = (await sql<Row>`select * from document_version where id = ${claims.i}`.execute(tx))
            .rows[0];
          if (!v || v.scan_status !== 'CLEAN' || v.purged_at) return null;
          let bytes = await docs.store.get(claims.t, String(v.object_key));
          if (!bytes && String(v.uploaded_via) === 'CUSTOMER_LINK') {
            const key = String(v.object_key).replace(/\\/g, '/');
            if (key.startsWith(`${claims.t}/`) && !key.includes('..')) {
              bytes = await (deps.customerUploadStore ?? new LocalDocumentStorage()).get(claims.t, String(v.object_key));
            }
          }
          return bytes ? { bytes, type: String(v.detected_mime), name: String(v.file_name) } : null;
        }
        return null;
      });
      if (!file) throw AppError.of('NOT_FOUND', 'File not found.');
      res.set('Cache-Control', 'no-store');
      res.set('Content-Type', file.type);
      res.set('Content-Disposition', `${claims.d}; filename="${file.name.replace(/["\\\r\n]/g, '_')}"`);
      res.set('X-Content-Type-Options', 'nosniff');
      res.send(file.bytes);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
