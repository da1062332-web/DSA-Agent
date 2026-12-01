// apps/api/src/modules/origination/applications/document-digilocker.ts — owner: Prathamesh (P4-07, documents lane).
//   API-DOC-012 POST /v1/applications/{id}/documents/digilocker-pulls   document.upload; Idempotency-Key; fetches one document the customer issued
//                                                                        to DigiLocker and stores it exactly like an upload
// The customer's own authorisation (`authorizationRef`) is what lets us read the document: it goes to DigiLocker and nowhere else. It is never
// stored, logged, audited or returned, and not even hashed into the idempotency record (the request body is recorded without it).
//
// Rules, in the order they are checked:
//   * the application is in the caller's scope (else 404) and the checklist item is on it, still waiting for a file, of the declared type;
//   * an Aadhaar card is never pulled: what DigiLocker issues is a PDF that holds the full number, and a PDF cannot be covered (422);
//   * the customer has a live consent for it (VERIFICATION_CHECK, target DIGILOCKER), else 403 CONSENT_REQUIRED;
//   * the tenant has an ACTIVE DigiLocker connection and a malware scanner is ready, else 503 (it fails closed, nothing is fetched);
//   * what comes back is NOT trusted: the type's mime and size rules apply, then the bytes go to quarantine, are scanned, and only a CLEAN file is
//     copied to the store that serves files. From there it is the same as an upload (`registerVersion`): a clean file submits the checklist
//     item, a held one does not, and a clean PAN card or bank statement is read for its masked fields by the usual job.
// A vendor failure stores nothing and leaves the application as it was.
import {
  AADHAAR_DOCUMENT_TYPE,
  AppError,
  DigiLockerPullSchema,
  type DigiLockerNotFetchedReason,
  type DigiLockerPullInput,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import type { Row } from './db';
import { sha256Hex } from './document-store';
import {
  MAX_UPLOAD_BYTES,
  assertAcceptsDocuments,
  assertMalwareScannerReady,
  documentDeps,
  registerVersion,
  scopedApplication,
  toVersion,
  typeFor,
} from './documents';

/** The consent a pull needs: the customer agreed to a verification check done through DigiLocker. */
export const DIGILOCKER_CONSENT_PURPOSE = 'VERIFICATION_CHECK';
export const DIGILOCKER_CONSENT_TARGET = 'DIGILOCKER';

const EXTENSION: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/** The error for a document DigiLocker did not hand over. Fixed text: nothing the customer or the vendor sent is echoed. */
function notFetched(reason: DigiLockerNotFetchedReason): AppError {
  switch (reason) {
    case 'AUTHORISATION_REJECTED':
      return AppError.of(
        'VALIDATION_ERROR',
        'DigiLocker did not accept the authorisation. Ask the customer to authorise again.',
        [{ field: 'authorizationRef', issue: 'AUTHORISATION_REJECTED' }],
      );
    case 'DOCUMENT_NOT_FOUND':
      return AppError.of('VALIDATION_ERROR', 'DigiLocker has no document for this reference.', [
        { field: 'documentUri', issue: 'DOCUMENT_NOT_FOUND' },
      ]);
    case 'RATE_LIMITED':
      return AppError.of('RATE_LIMITED', 'DigiLocker is busy. Try again later.');
    case 'NO_ACTIVE_CONNECTION':
    case 'CONNECTION_UNUSABLE':
    case 'PROVIDER_REFUSED':
      return AppError.of(
        'DEPENDENCY_UNAVAILABLE',
        'DigiLocker is not available for this organisation right now.',
      );
  }
}

/** Fetches one DigiLocker document into the checklist item and returns the new version row. Runs in the caller's transaction. */
export async function pullFromDigiLocker(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  applicationId: string,
  input: DigiLockerPullInput,
): Promise<Row> {
  const tenantId = ctx.principal.tenantId as string;
  const app = await scopedApplication(tx, ctx, 'document.upload', applicationId);
  const item = (
    await sql<Row>`
      select * from checklist_item where id = ${input.checklistItemId} and application_id = ${String(app.id)}`.execute(
      tx,
    )
  ).rows[0];
  if (!item) throw AppError.of('NOT_FOUND', 'Checklist item not found.');
  const typeCode = String(item.document_type_code);

  if (typeCode === AADHAAR_DOCUMENT_TYPE || input.documentTypeCode === AADHAAR_DOCUMENT_TYPE) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'An Aadhaar card is not taken from DigiLocker: its file holds the full number and cannot be covered. Ask the customer for a photo of the card.',
      [{ field: 'documentTypeCode', issue: 'AADHAAR_NOT_PULLED' }],
    );
  }
  if (typeCode !== input.documentTypeCode) {
    throw AppError.of('VALIDATION_ERROR', 'The document type does not match the checklist item.', [
      { field: 'documentTypeCode', issue: 'DOES_NOT_MATCH_ITEM' },
    ]);
  }
  assertAcceptsDocuments(app, item);

  // The customer must have agreed. Checked before anything is fetched.
  if (!deps.consentPort) throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Consent checks are not available.');
  const consent = await deps.consentPort.findActive(tx, {
    customerId: String(app.customer_id),
    purpose: DIGILOCKER_CONSENT_PURPOSE,
    purposeTarget: DIGILOCKER_CONSENT_TARGET,
  });
  if (!consent) {
    throw AppError.of('CONSENT_REQUIRED', 'The customer has not agreed to fetch documents from DigiLocker.', [
      { field: 'consent', issue: 'DIGILOCKER_REQUIRED' },
    ]);
  }

  // Fail closed: no connection, or nothing that can scan the file, means nothing is fetched.
  const port = deps.digiLockerPort;
  if (!port || !(await port.isConfigured(tx, ctx))) {
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'DigiLocker is not set up for this organisation.');
  }
  await assertMalwareScannerReady(deps);

  const outcome = await port.fetchDocument(tx, ctx, {
    documentUri: input.documentUri,
    authorizationRef: input.authorizationRef,
    correlationId: ctx.correlationId,
  });
  if (outcome.kind === 'UNKNOWN') {
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'DigiLocker did not answer in time. Try again.');
  }
  if (outcome.kind === 'NOT_FETCHED') throw notFetched(outcome.reason);

  // What comes back is not trusted: the type's own rules apply before anything is stored.
  const bytes = Buffer.from(outcome.bytes);
  const type = await typeFor(tx, typeCode);
  const extension = EXTENSION[outcome.mimeType];
  if (!extension || !type.allowedMime.includes(outcome.mimeType)) {
    throw AppError.of('VALIDATION_ERROR', `${type.name} accepts ${type.allowedMime.join(', ')}.`, [
      { field: 'file', issue: 'NOT_ALLOWED' },
    ]);
  }
  if (bytes.length === 0) {
    throw AppError.of('VALIDATION_ERROR', 'DigiLocker returned an empty file.', [
      { field: 'file', issue: 'EMPTY' },
    ]);
  }
  if (bytes.length > type.maxSizeBytes || bytes.length > MAX_UPLOAD_BYTES) {
    throw AppError.of('VALIDATION_ERROR', `${type.name} is limited to ${type.maxSizeBytes} bytes.`, [
      { field: 'file', issue: 'TOO_LARGE' },
    ]);
  }

  // Quarantine, scan, and only then the store that serves files: the same steps as an upload.
  const docs = documentDeps(deps);
  const sha256 = sha256Hex(bytes);
  const fileName = `${typeCode.toLowerCase()}-digilocker.${extension}`;
  const name = `${deps.ids.next('upi')}-${sha256}`;
  const heldKey = await docs.quarantine.put(tenantId, name, bytes);
  const scan = await docs.scanner.scan(bytes, fileName, outcome.mimeType);
  const scanStatus = scan.clean ? 'CLEAN' : scan.scanStatus === 'INFECTED' ? 'INFECTED' : 'QUARANTINED';
  const objectKey = scanStatus === 'CLEAN' ? await docs.store.put(tenantId, name, bytes) : heldKey;

  const registered = await registerVersion(deps, tx, ctx, {
    checklistItemId: String(item.id),
    applicationId: String(app.id),
    documentTypeCode: typeCode,
    fileName,
    sha256,
    sizeBytes: bytes.length,
    mimeType: outcome.mimeType,
    scanStatus,
    objectKey,
    via: 'STAFF',
    origin: 'DIGILOCKER',
  });
  // Provenance, without the document reference or the authorisation: which provider answered, for which document, and what the scan said.
  await deps.audit.record(tx, ctx, {
    action: 'document.digilocker_pulled',
    entityType: 'DOCUMENT',
    entityId: registered.documentId,
    after: {
      versionId: registered.versionId,
      documentTypeCode: typeCode,
      provider: outcome.provider,
      scanStatus,
    },
    permissionUsed: 'document.upload',
  });
  return (await sql<Row>`select * from document_version where id = ${registered.versionId}`.execute(tx))
    .rows[0]!;
}

export function registerDigiLockerRoutes(router: Router, deps: ApiDeps): void {
  router.post('/applications/:id/documents/digilocker-pulls', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.upload');
    const key = idempotencyKey(req);
    const input = DigiLockerPullSchema.parse(req.body);
    // The idempotency record keeps a hash of the request: it is built without the customer's authorisation.
    const recorded = {
      checklistItemId: input.checklistItemId,
      documentTypeCode: input.documentTypeCode,
      documentUri: input.documentUri,
    };
    const applicationId = String(req.params.id);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        {
          key,
          method: 'POST',
          path: `/v1/applications/${applicationId}/documents/digilocker-pulls`,
          body: recorded,
        },
        async () => {
          const version = await pullFromDigiLocker(deps, tx, ctx, applicationId, input);
          return { status: 201, body: toVersion(version), resourceRef: String(version.id) };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });
}
