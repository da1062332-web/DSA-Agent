// apps/web/src/features/document-sharing/document-sharing-flow.spec.ts
// Frontend integration & validation tests for Document Sharing (MOD-DSH).
import { describe, expect, it } from 'vitest';
import {
  CreateUploadLinkSchema,
  PublicUploadLinkStatusSchema,
  VerifyUploadOtpSchema,
  CreateShareSchema,
  UploadFileResponseSchema,
} from '@dsa/contracts';
import {
  MAX_PUBLIC_UPLOAD_BYTES,
  formatFileSize,
  isImageFile,
  isPdfFile,
  nextPendingChecklistItemId,
  validatePublicUploadFile,
} from './public-upload-helpers';
import { countUploadedDocuments, defaultSharePurpose, pickPrimaryContact } from './share-contact';

describe('Frontend Document Sharing Flow Tests (MOD-DSH)', () => {
  it('FE-DSH-001: validates CreateUploadLink form values and defaults otpRequired to false', () => {
    const valid = {
      applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      checklistItemIds: ['chk_bank_statement', 'chk_salary_slip'],
      expiresInHours: 48,
      maxUses: 5,
    };
    const parsed = CreateUploadLinkSchema.parse(valid);
    expect(parsed.applicationId).toBe('app_01ARZ3NDEKTSV4RRFFQ69G5FAV');
    expect(parsed.checklistItemIds).toEqual(['chk_bank_statement', 'chk_salary_slip']);
    expect(parsed.expiresInHours).toBe(48);
    expect(parsed.otpRequired).toBe(false);
  });

  it('FE-DSH-002: rejects invalid application id on link creation', () => {
    expect(() =>
      CreateUploadLinkSchema.parse({
        applicationId: 'invalid-id-format',
        checklistItemIds: ['chk_pan'],
      }),
    ).toThrow();
  });

  it('FE-DSH-003: validates PublicUploadLinkStatus schema', () => {
    const statusPayload = {
      status: 'PENDING_OTP',
      expiresAt: '2026-10-15T12:00:00.000Z',
      otpRequired: true,
      maskedContact: '+91 ******3456',
      requestedItems: [
        {
          checklistItemId: 'chk_bank_statement',
          documentTypeCode: 'BANK_STATEMENT',
          ordinal: 1,
          mandatory: true,
        },
      ],
    };

    const parsed = PublicUploadLinkStatusSchema.parse(statusPayload);
    expect(parsed.status).toBe('PENDING_OTP');
    expect(parsed.requestedItems[0]?.mandatory).toBe(true);
    expect(parsed.maskedContact).toBe('+91 ******3456');

    const directStatus = PublicUploadLinkStatusSchema.parse({
      status: 'READY_FOR_UPLOAD',
      expiresAt: '2026-10-15T12:00:00.000Z',
      otpRequired: false,
      maskedContact: '+91 ******3456',
      uploadSessionToken: 'direct_sess_token',
      requestedItems: statusPayload.requestedItems,
    });
    expect(directStatus.uploadSessionToken).toBe('direct_sess_token');
  });

  it('FE-DSH-004: validates 6-digit OTP schema', () => {
    expect(() => VerifyUploadOtpSchema.parse({ otp: '12345' })).toThrow();
    expect(() => VerifyUploadOtpSchema.parse({ otp: '1234567' })).toThrow();
    expect(() => VerifyUploadOtpSchema.parse({ otp: 'abcdef' })).toThrow();
    expect(VerifyUploadOtpSchema.parse({ otp: '123456' })).toEqual({ otp: '123456' });
  });

  it('FE-DSH-005: validates CreateShare package form schema', () => {
    const shareForm = {
      applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      recipientType: 'LENDER',
      recipientId: 'len_hdfc_bank',
      recipientContact: {
        name: 'Pooja Sharma',
        email: 'pooja.sharma@hdfcbank.com',
      },
      purpose: 'LENDER_SUBMISSION',
      expiresInDays: 7,
      documentIds: ['doc_01ARZ3NDEKTSV4RRFFQ69G5FAV'],
      watermarkText: 'HDFC_SUBMISSION',
    };

    const parsed = CreateShareSchema.parse(shareForm);
    expect(parsed.recipientType).toBe('LENDER');
    expect(parsed.purpose).toBe('LENDER_SUBMISSION');
    expect(parsed.recipientContact.email).toBe('pooja.sharma@hdfcbank.com');
  });

  it('FE-DSH-006: parses UploadFileResponse correctly', () => {
    const responsePayload = {
      documentId: 'doc_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      checklistItemId: 'chk_bank_statement',
      filename: 'salary_statement.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 245010,
      status: 'SUBMITTED',
      uploadedAt: '2026-10-13T10:00:00.000Z',
    };

    const parsed = UploadFileResponseSchema.parse(responsePayload);
    expect(parsed.status).toBe('SUBMITTED');
    expect(parsed.fileSizeBytes).toBe(245010);
  });

  it('FE-DSH-007: picks primary banking partner contact by escalation level and defaults purpose', () => {
    expect(pickPrimaryContact([])).toBeNull();
    expect(
      pickPrimaryContact([
        { id: 'c2', name: 'Regional Head', email: 'head@bank.com', escalationLevel: 2 },
        { id: 'c1', name: 'Credit Ops', email: 'ops@bank.com', escalationLevel: 1 },
      ])?.id,
    ).toBe('c1');
    expect(
      pickPrimaryContact([
        { id: 'c1', name: 'No Email', email: '   ', escalationLevel: 1 },
        { id: 'c2', name: 'Ops', email: 'ops@bank.com', escalationLevel: 2 },
      ])?.id,
    ).toBe('c2');
    expect(defaultSharePurpose('AUDITOR')).toBe('AUDIT_INSPECTION');
    expect(defaultSharePurpose('LENDER')).toBe('LENDER_SUBMISSION');
    expect(
      countUploadedDocuments([
        { documentId: null },
        { documentId: 'doc_01ARZ3NDEKTSV4RRFFQ69G5FAV' },
        { documentId: undefined },
      ]),
    ).toBe(1);
    expect(countUploadedDocuments([{ documentId: null }])).toBe(0);
  });

  it('FE-DSH-008: validates public upload preview helpers, size/type checks, and next pending item', () => {
    expect(isImageFile({ name: 'pan.jpg', type: 'image/jpeg' })).toBe(true);
    expect(isImageFile({ name: 'scan.PNG', type: '' })).toBe(true);
    expect(isPdfFile({ name: 'statement.pdf', type: 'application/pdf' })).toBe(true);
    expect(isPdfFile({ name: 'pan.png', type: 'image/png' })).toBe(false);

    expect(validatePublicUploadFile({ name: 'pan.pdf', type: 'application/pdf', size: 1024 })).toBeNull();
    expect(validatePublicUploadFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 })).toMatch(/empty/i);
    expect(
      validatePublicUploadFile({
        name: 'huge.pdf',
        type: 'application/pdf',
        size: MAX_PUBLIC_UPLOAD_BYTES + 1,
      }),
    ).toMatch(/15MB/);
    expect(validatePublicUploadFile({ name: 'script.exe', type: 'application/x-msdownload', size: 100 })).toMatch(
      /PDF, PNG, and JPG/,
    );

    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');

    expect(
      nextPendingChecklistItemId(
        [
          { checklistItemId: 'chk_1', alreadyUploaded: true },
          { checklistItemId: 'chk_2', alreadyUploaded: false },
          { checklistItemId: 'chk_3', alreadyUploaded: false },
        ],
        'chk_2',
        new Set(['chk_2']),
      ),
    ).toBe('chk_3');
  });
});
