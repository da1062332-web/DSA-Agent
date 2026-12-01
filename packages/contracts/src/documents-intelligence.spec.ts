// P4-07: the additive contract changes for document storage and intelligence (Contracts section 15, 2026-12-01): the INFECTED scan status, the
// masked fields a machine reads from a document, the DigiLocker pull request, and the two capability descriptors. Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  AADHAAR_DOCUMENT_TYPE,
  DOCUMENT_SCAN_STATUSES,
  DigiLockerPullSchema,
  DocumentVersionSchema,
  EXTRACTABLE_DOCUMENT_TYPES,
  ExtractedFieldsSchema,
} from './documents';
import { STANDARD_CAPABILITY_DESCRIPTORS } from './integrations';
import { S3_FREE_TEXT_PATTERNS } from './s3-text';

const version = (over: Record<string, unknown> = {}) => ({
  id: 'dvr_1',
  versionNo: 1,
  fileName: 'pan.png',
  sha256: 'a'.repeat(64),
  sizeBytes: 100,
  detectedMime: 'image/png',
  scanStatus: 'CLEAN',
  reviewStatus: 'PENDING',
  validUntil: null,
  uploadedBy: 'usr_1',
  uploadedVia: 'STAFF',
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

describe('P4-07 scan status and extracted fields', () => {
  it('TEST-DOC-001 the scan status keeps its three old values and gains INFECTED; a version may carry its masked extraction', () => {
    expect([...DOCUMENT_SCAN_STATUSES]).toEqual(['PENDING', 'CLEAN', 'QUARANTINED', 'INFECTED']);
    for (const scanStatus of DOCUMENT_SCAN_STATUSES)
      expect(DocumentVersionSchema.safeParse(version({ scanStatus })).success, scanStatus).toBe(true);
    expect(DocumentVersionSchema.safeParse(version({ scanStatus: 'VIRUS' })).success).toBe(false);
    // A version written before P4-07 has neither field and still parses.
    expect(DocumentVersionSchema.safeParse(version()).success).toBe(true);
    const withFields = DocumentVersionSchema.parse(
      version({
        extracted: { kind: 'PAN_CARD', panMasked: 'ABCDE****F', holderName: 'Asha Rao' },
        extractedAt: '2026-12-01T00:00:00.000Z',
      }),
    );
    expect(withFields.extracted).toEqual({
      kind: 'PAN_CARD',
      panMasked: 'ABCDE****F',
      holderName: 'Asha Rao',
    });
  });

  it('TEST-DOC-002 only a masked PAN is a PAN field: a full PAN, a wrong mask and any extra key are refused', () => {
    const ok = { kind: 'PAN_CARD', panMasked: 'ABCDE****F', holderName: 'Asha Rao' };
    expect(ExtractedFieldsSchema.safeParse(ok).success).toBe(true);
    expect(ExtractedFieldsSchema.safeParse({ ...ok, panMasked: null, holderName: null }).success).toBe(true);
    for (const bad of [
      { ...ok, panMasked: 'ABCDE1234F' },
      { ...ok, panMasked: 'ABCDE***F' },
      { ...ok, panMasked: 'abcde****f' },
      { ...ok, dateOfBirth: '1990-01-01' },
      { ...ok, dob: '01/01/1990' },
      { ...ok, aadhaar: '123456789012' },
      { ...ok, holderName: '' },
      { kind: 'PAN_CARD', panMasked: 'ABCDE****F' },
    ]) {
      expect(ExtractedFieldsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('TEST-DOC-003 a bank statement gives a bank, a holder and a period, and no account number, UTR or balance can be added', () => {
    const ok = {
      kind: 'BANK_STATEMENT',
      bankName: 'Example Bank',
      holderName: 'Asha Rao',
      periodFrom: '2026-04-01',
      periodTo: '2026-09-30',
    };
    expect(ExtractedFieldsSchema.safeParse(ok).success).toBe(true);
    expect(ExtractedFieldsSchema.safeParse({ ...ok, periodFrom: null, periodTo: null }).success).toBe(true);
    for (const bad of [
      { ...ok, accountNumber: '123456789012' },
      { ...ok, accountLast4: '9012' },
      { ...ok, utr: 'X' },
      { ...ok, openingBalance: '100.00' },
      { ...ok, periodFrom: '01/04/2026' },
      { ...ok, kind: 'AADHAAR' },
    ]) {
      expect(ExtractedFieldsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('TEST-DOC-004 an allowed extraction never matches a free-text sensitive pattern, so the one definition in s3-text.ts and the database agree', () => {
    const allowed = [
      JSON.stringify({ kind: 'PAN_CARD', panMasked: 'ABCDE****F', holderName: 'Asha Rao' }),
      JSON.stringify({
        kind: 'BANK_STATEMENT',
        bankName: 'Example Bank',
        holderName: 'Asha Rao',
        periodFrom: '2026-04-01',
        periodTo: '2026-09-30',
      }),
    ];
    for (const text of allowed)
      for (const pattern of S3_FREE_TEXT_PATTERNS)
        expect(pattern.test(text), `${pattern} on ${text}`).toBe(false);
  });

  it('TEST-DOC-005 only a PAN card and a bank statement are read; Aadhaar has its own code', () => {
    expect(EXTRACTABLE_DOCUMENT_TYPES).toEqual({ PAN_CARD: 'PAN_CARD', BANK_STATEMENT: 'BANK_STATEMENT' });
    expect(Object.keys(EXTRACTABLE_DOCUMENT_TYPES)).not.toContain(AADHAAR_DOCUMENT_TYPE);
    expect(AADHAAR_DOCUMENT_TYPE).toBe('AADHAAR_MASKED');
  });
});

describe('P4-07 DigiLocker pull and capabilities', () => {
  const pull = (over: Record<string, unknown> = {}) => ({
    checklistItemId: 'chk_1',
    documentTypeCode: 'PAN_CARD',
    documentUri: 'in.gov.pan-PANCR-ABCDE1234F',
    authorizationRef: 'synthetic-authorisation-0001',
    ...over,
  });

  it('TEST-DOC-006 a pull names the checklist item, a document type, the issued uri and the authorisation; each is checked', () => {
    expect(DigiLockerPullSchema.safeParse(pull()).success).toBe(true);
    for (const bad of [
      { checklistItemId: '' },
      { documentTypeCode: 'pan card' },
      { documentUri: 'has spaces' },
      { documentUri: '../../etc/passwd?x' },
      { documentUri: '../../x' },
      { documentUri: 'in.gov.pan/../x' },
      { authorizationRef: 'short' },
      { authorizationRef: 'x'.repeat(4001) },
    ]) {
      expect(DigiLockerPullSchema.safeParse(pull(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('TEST-DOC-007 the two new capabilities are described, nothing existing changed, and both list the mock provider (refused in production by the registry)', () => {
    const ocr = STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'STORAGE.DOC_OCR');
    const locker = STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'VERIFICATION.DIGILOCKER');
    expect(ocr).toMatchObject({
      category: 'STORAGE',
      dataClassification: 'S3',
      supportedProviders: ['GOOGLE_VISION', 'MOCK'],
    });
    expect(locker).toMatchObject({
      category: 'VERIFICATION',
      dataClassification: 'S3',
      supportedProviders: ['DIGILOCKER', 'MOCK'],
    });
    expect(
      STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'STORAGE.DOC_SCAN')?.supportedProviders,
    ).toEqual(['CLAMAV', 'MOCK']);
  });
});
