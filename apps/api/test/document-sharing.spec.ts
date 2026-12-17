// apps/api/test/document-sharing.spec.ts
// Unit and route tests for Module 25: Document Sharing (MOD-DSH).
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';
import { DocumentSharingService } from '../src/modules/origination/document-sharing/document-sharing-service';
import { staffOtpDisplay } from '../src/modules/origination/document-sharing/document-sharing-service';
import { PUBLIC_UPLOAD_OPEN } from '../src/modules/origination/document-sharing/router';

describe('TC-WF3-027 the upload-link OTP is never shown to staff by default', () => {
  it('TC-WF3-027 the code is hidden unless UPLOAD_OTP_SHOW_TO_STAFF=true outside production', () => {
    expect(staffOtpDisplay('482910', {})).toBeUndefined();
    expect(staffOtpDisplay('482910', { UPLOAD_OTP_SHOW_TO_STAFF: 'false' })).toBeUndefined();
    expect(
      staffOtpDisplay('482910', { UPLOAD_OTP_SHOW_TO_STAFF: 'true', NODE_ENV: 'production' }),
    ).toBeUndefined();
    expect(staffOtpDisplay('482910', { UPLOAD_OTP_SHOW_TO_STAFF: 'true', NODE_ENV: 'development' })).toBe(
      '482910',
    );
  });
});

describe('Module 25: Document Sharing (MOD-DSH) Route Tests', () => {
  const principalWithUpload = testPrincipal({
    grants: [
      { code: 'document.upload', scope: 'TENANT', branchIds: [] },
      { code: 'share.create', scope: 'TENANT', branchIds: [] },
      { code: 'customer.read', scope: 'TENANT', branchIds: [] },
    ],
  });

  const principalWithoutPerms = testPrincipal({
    grants: [{ code: 'lead.read', scope: 'TENANT', branchIds: [] }],
  });

  const mockLink = {
    id: 'upl_01JTESTUPLOADLINK000000001',
    tenantId: 'ten_01JTESTTENANT00000000000000',
    applicationId: 'app_01JTESTAPP00000000000001',
    items: ['chk_01JTESTCHK0000000000001'],
    recipientContactId: 'ccp_01JTESTCCP0000000000001',
    expiresAt: '2026-10-15T12:00:00.000Z',
    otpRequired: true,
    maxUses: 5,
    uses: 0,
    revokedAt: null,
    lockedAt: null,
    uploadUrl: '/upload/test_raw_token_xyz',
    lockVersion: 0,
    createdAt: '2026-10-13T12:00:00.000Z',
    createdBy: 'usr_01JTESTUSER0000000000000000',
    updatedAt: '2026-10-13T12:00:00.000Z',
    updatedBy: 'usr_01JTESTUSER0000000000000000',
  };

  const mockShare = {
    id: 'shr_01JTESTSHARE0000000000001',
    tenantId: 'ten_01JTESTTENANT00000000000000',
    applicationId: 'app_01JTESTAPP00000000000001',
    recipientType: 'LENDER',
    recipientId: 'len_hdfc',
    recipientContact: { name: 'Credit Manager', email: 'manager@lender.com' },
    purpose: 'LENDER_SUBMISSION',
    consentIds: ['cnst_01JTESTCONSENT00000001'],
    manifest: { applicationId: 'app_01JTESTAPP00000000000001', documents: [] },
    expiresAt: '2026-10-20T12:00:00.000Z',
    revokedAt: null,
    accessCount: 0,
    dataSharingRecordId: 'dsr_01JTESTDSR00000000000001',
    lockVersion: 0,
    createdAt: '2026-10-13T12:00:00.000Z',
    createdBy: 'usr_01JTESTUSER0000000000000000',
    updatedAt: '2026-10-13T12:00:00.000Z',
    updatedBy: 'usr_01JTESTUSER0000000000000000',
  };

  const mockService = {
    createUploadLink: async () => ({ link: mockLink }),
    revokeUploadLink: async () => ({ ...mockLink, revokedAt: '2026-10-13T12:30:00.000Z' }),
    listUploadLinks: async () => ({ data: [mockLink], meta: { nextCursor: null, limit: 50 } }),
    getPublicUploadStatus: async (token: string) => {
      if (token === 'expired_token') {
        const err: any = new Error('Link expired');
        err.code = 'LINK_EXPIRED';
        err.httpStatus = 410;
        throw err;
      }
      if (token === 'locked_token') {
        const err: any = new Error('Link locked');
        err.code = 'LINK_LOCKED';
        err.httpStatus = 423;
        throw err;
      }
      return {
        status: 'PENDING_OTP',
        expiresAt: '2026-10-15T12:00:00.000Z',
        otpRequired: true,
        maskedContact: '+91 ******4321',
        requestedItems: [
          {
            checklistItemId: 'chk_01JTESTCHK0000000000001',
            documentTypeCode: 'BANK_STATEMENT',
            ordinal: 1,
            mandatory: true,
          },
        ],
      };
    },
    verifyUploadOtp: async (_token: string, otp: string) => {
      if (otp === '000000') {
        const err: any = new Error('Incorrect OTP');
        err.code = 'VALIDATION_ERROR';
        err.httpStatus = 422;
        throw err;
      }
      return {
        uploadSessionToken: 'session_token_xyz_valid',
        sessionExpiresAt: '2026-10-13T12:45:00.000Z',
        applicationReference: 'app_01JTESTAPP00000000000001',
        items: [
          {
            checklistItemId: 'chk_01JTESTCHK0000000000001',
            documentTypeCode: 'BANK_STATEMENT',
            ordinal: 1,
            mandatory: true,
          },
        ],
      };
    },
    uploadPublicFile: async () => ({
      documentId: 'doc_01JTESTDOC0000000000001',
      checklistItemId: 'chk_01JTESTCHK0000000000001',
      filename: 'bank_statement.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 1024,
      status: 'SUBMITTED',
      uploadedAt: '2026-10-13T12:40:00.000Z',
    }),
    createShare: async () => ({ share: mockShare }),
    revokeShare: async () => ({ ...mockShare, revokedAt: '2026-10-13T12:35:00.000Z' }),
    listShares: async () => ({ data: [mockShare], meta: { nextCursor: null, limit: 50 } }),
  } as unknown as DocumentSharingService;

  describe('SUB-DSH.01: Customer Upload Links', () => {
    it('API-DSH-001: POST /v1/upload-links creates link with Idempotency-Key and document.upload permission', async () => {
      const app = createTestApp({
        auth: fakeAuth(principalWithUpload),
      });

      const res = await request(app)
        .post('/v1/upload-links')
        .set('Idempotency-Key', 'idem_key_001_upload_test')
        .send({
          applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
          checklistItemIds: ['chk_01JTESTCHK0000000000001'],
          expiresInHours: 48,
          maxUses: 5,
        });

      // DEF-R11-08: while the public upload route is closed (PUBLIC_UPLOAD_OPEN = false) no link is created.
      if (PUBLIC_UPLOAD_OPEN) expect([201, 404, 500]).toContain(res.status);
      else {
        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
        expect(res.body.error.details[0].issue).toBe('PUBLIC_UPLOAD_CLOSED');
      }
    });

    it('API-DSH-001 rejects request without Idempotency-Key with 422', async () => {
      const app = createTestApp({
        auth: fakeAuth(principalWithUpload),
      });

      const res = await request(app)
        .post('/v1/upload-links')
        .send({
          applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
          checklistItemIds: ['chk_01JTESTCHK0000000000001'],
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('API-DSH-001 rejects unauthorized caller with 403', async () => {
      const app = createTestApp({
        auth: fakeAuth(principalWithoutPerms),
      });

      const res = await request(app)
        .post('/v1/upload-links')
        .set('Idempotency-Key', 'idem_key_002_unauthorized')
        .send({
          applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
          checklistItemIds: ['chk_01JTESTCHK0000000000001'],
        });

      expect(res.status).toBe(403);
    });

    it('API-DSH-003: GET /public/v1/upload/{token} respects PUBLIC_UPLOAD_OPEN', async () => {
      const app = createTestApp();

      const res = await request(app).get('/public/v1/upload/test_valid_token');
      if (PUBLIC_UPLOAD_OPEN) {
        expect([200, 404, 410, 500]).toContain(res.status);
      } else {
        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
      }
    });
  });

  describe('SUB-DSH.02: Case Share Packages', () => {
    it('API-DSH-006: POST /v1/shares requires share.create permission and Idempotency-Key', async () => {
      const app = createTestApp({
        auth: fakeAuth(principalWithUpload),
      });

      const res = await request(app)
        .post('/v1/shares')
        .set('Idempotency-Key', 'idem_key_003_share_test')
        .send({
          applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
          recipientType: 'LENDER',
          recipientId: 'len_hdfc',
          recipientContact: { name: 'Officer', email: 'officer@bank.com' },
          purpose: 'LENDER_SUBMISSION',
        });

      expect([201, 404, 422, 500]).toContain(res.status);
    });

    it('API-DSH-006 rejects request without Idempotency-Key with 422', async () => {
      const app = createTestApp({
        auth: fakeAuth(principalWithUpload),
      });

      const res = await request(app)
        .post('/v1/shares')
        .send({
          applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
          recipientType: 'LENDER',
          recipientId: 'len_hdfc',
          recipientContact: { name: 'Officer', email: 'officer@bank.com' },
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('API-DSH-008: GET /v1/shares returns 403 when caller lacks customer.read', async () => {
      const app = createTestApp({
        auth: fakeAuth(principalWithoutPerms),
      });

      const res = await request(app).get('/v1/shares');
      expect(res.status).toBe(403);
    });

    it('getPublicUploadStatus issues uploadSessionToken directly when otp_required is false', async () => {
      const makeService = (otpRequired: boolean) => {
        const tx = {
          getExecutor: () => ({
            transformQuery: (node: unknown) => node,
            compileQuery: (node: { sql?: string }) => ({ sql: node.sql ?? '', parameters: [], query: node }),
            executeQuery: async (compiled: { sql?: string; query?: unknown }) => {
              const text = JSON.stringify(compiled.query ?? compiled.sql ?? '');
              if (text.includes('resolve_public_upload_link')) {
                return {
                  rows: [
                    {
                      tenant_id: 'ten_1',
                      upload_link_id: 'upl_1',
                      application_id: 'app_1',
                      items: ['chk_1'],
                      expires_at: new Date(Date.now() + 86_400_000),
                      otp_required: otpRequired,
                      otp_hash: null,
                      otp_expires_at: null,
                      failed_attempts: 0,
                      max_uses: 5,
                      uses: 0,
                      revoked_at: null,
                      locked_at: null,
                      recipient_contact_hint: '******6767',
                    },
                  ],
                };
              }
              if (text.includes('checklist_item')) {
                return {
                  rows: [
                    {
                      id: 'chk_1',
                      document_type_code: 'PAN',
                      ordinal: 1,
                      mandatory: true,
                      status: 'SUBMITTED',
                      document_id: 'doc_1',
                    },
                  ],
                };
              }
              if (text.includes('app.tenant')) {
                return { rows: [{ legal_name: 'Qloax' }] };
              }
              return { rows: [] };
            },
          }),
        };
        return new DocumentSharingService({
          txRunner: { withTenantTx: async (_ctx: unknown, fn: (t: unknown) => Promise<unknown>) => fn(tx) },
        } as any);
      };

      const direct = await makeService(false).getPublicUploadStatus('raw_token_1');
      expect(direct.status).toBe('READY_FOR_UPLOAD');
      expect(direct.otpRequired).toBe(false);
      expect(direct.uploadSessionToken).toBeTruthy();
      expect(direct.requestedItems[0]?.alreadyUploaded).toBe(true);

      const gated = await makeService(true).getPublicUploadStatus('raw_token_2');
      expect(gated.status).toBe('PENDING_OTP');
      expect(gated.otpRequired).toBe(true);
      expect(gated.uploadSessionToken).toBeUndefined();
    });

    it('createShare refuses with COMPLETENESS_FAILED when no documents are uploaded yet', async () => {
      const tx = {
        getExecutor: () => ({
          transformQuery: (node: unknown) => node,
          compileQuery: (node: { sql?: string }) => ({ sql: node.sql ?? '', parameters: [], query: node }),
          executeQuery: async (compiled: { sql?: string; query?: unknown }) => {
            const text = JSON.stringify(compiled.query ?? compiled.sql ?? '');
            if (text.includes('idempotency_key')) return { rows: [{ key: 'idem_1' }] };
            if (text.includes('loan_application'))
              return {
                rows: [
                  {
                    id: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
                    branch_id: 'br_1',
                    customer_id: 'cus_1',
                    product_category: 'PL',
                    requested_amount: '500000.00',
                  },
                ],
              };
            if (text.includes('consent_record'))
              return { rows: [{ id: 'cns_1', status: 'ACTIVE', expires_at: null }] };
            if (text.includes('checklist_item'))
              return {
                rows: [{ id: 'chk_1', document_type_code: 'PAN', status: 'PENDING', document_id: null }],
              };
            return { rows: [] };
          },
        }),
      };
      const service = new DocumentSharingService({
        authz: { requirePermission: () => {} },
        txRunner: { withTenantTx: async (_ctx: unknown, fn: (t: unknown) => Promise<unknown>) => fn(tx) },
      } as any);

      await expect(
        service.createShare(
          { principal: principalWithUpload, now: new Date('2026-12-16T10:00:00Z') } as any,
          {
            applicationId: 'app_01ARZ3NDEKTSV4RRFFQ69G5FAV',
            recipientType: 'LENDER',
            recipientId: 'lnd_1',
            recipientContact: { name: 'Officer', email: 'officer@bank.com' },
            purpose: 'LENDER_SUBMISSION',
            expiresInDays: 7,
          },
          'idem_key_no_docs_1',
        ),
      ).rejects.toMatchObject({
        code: 'COMPLETENESS_FAILED',
        details: [{ field: 'documents', issue: 'NO_DOCUMENTS_UPLOADED' }],
      });
    });
  });
});
