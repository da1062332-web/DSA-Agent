// apps/api/src/modules/origination/document-sharing/aadhaar-upload.ts — owner: Prathamesh (P4-07, documents lane).
// The one rule for an Aadhaar upload, shared by every path that accepts a file for a document of type AADHAAR_MASKED (the staff and partner upload
// intents in origination/applications, and the customer upload links of this module): the picture is covered BEFORE anything is stored.
//   * only a JPEG or PNG: a PDF cannot be covered (a box painted over it leaves the text underneath);
//   * the ORIGINAL is scanned for malware in memory first, and a file that fails is refused outright and kept nowhere, because a held copy would
//     be unmasked;
//   * then the picture is covered by the masking port (a local engine, never a vendor); when that cannot be done with confidence the upload is
//     refused with 422 AADHAAR_MASKING_FAILED and nothing is stored. Without a masking port every Aadhaar upload is refused.
import { AppError, type AadhaarMaskingPort } from '@dsa/contracts';
import type { FileScannerPort } from './storage-port';

export async function coverAadhaarUpload(input: {
  masker: AadhaarMaskingPort | undefined;
  scanner: FileScannerPort;
  bytes: Buffer;
  mimeType: string;
  fileName: string;
}): Promise<Buffer> {
  const { masker, scanner, bytes, mimeType, fileName } = input;
  if (mimeType !== 'image/jpeg' && mimeType !== 'image/png') {
    throw AppError.of('VALIDATION_ERROR', 'An Aadhaar card is accepted only as a JPEG or PNG photo.', [
      { field: 'file', issue: 'AADHAAR_MASKING_FAILED', meta: { reason: 'NOT_AN_IMAGE' } },
    ]);
  }
  if (!masker) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'Aadhaar pictures cannot be processed right now. Try again later.',
      [{ field: 'file', issue: 'AADHAAR_MASKING_FAILED', meta: { reason: 'ENGINE_UNAVAILABLE' } }],
    );
  }
  const verdict = await scanner.scan(bytes, fileName, mimeType);
  if (!verdict.clean) {
    throw AppError.of('VALIDATION_ERROR', 'This file did not pass the security scan and was not stored.', [
      { field: 'file', issue: 'SCAN_FAILED' },
    ]);
  }
  return Buffer.from(await masker.mask(bytes, mimeType));
}
