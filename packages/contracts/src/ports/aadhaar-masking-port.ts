// packages/contracts/src/ports/aadhaar-masking-port.ts — owner: Prathamesh (documents lane; added 2026-12-01, additive, Contracts section 15, P4-07).
// A photo of an Aadhaar card must never be stored with its number readable. The documents module calls this port with the uploaded image BEFORE
// anything is stored, and stores only what it returns. The image is read and changed inside our own process: it is never sent to a vendor.
//
// What the result is: the same picture with every long run of digits painted out except its last four (so the first 8 digits of the 12-digit
// number, and the first 12 of a 16-digit virtual ID), and any QR code painted out, re-read after painting to prove nothing readable is left.
// Embedded metadata (EXIF) is dropped by the re-encoding. When that cannot be done with confidence the call throws an AppError VALIDATION_ERROR
// whose first detail is { field: 'file', issue: 'AADHAAR_MASKING_FAILED' } and nothing is stored.
export type AadhaarImageMimeType = 'image/jpeg' | 'image/png';

export interface AadhaarMaskingPort {
  mask(bytes: Uint8Array, mimeType: AadhaarImageMimeType): Promise<Uint8Array>;
}
