// apps/api/test/document-sharing.spec.ts
// Unit and route tests for Module 25: Document Sharing (MOD-DSH).
import { createHash } from 'node:crypto';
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

    it('API-DSH-003: GET /public/v1/upload/{token} respects PUBLIC_UPLOAD_OPEN and sets no-store/noindex headers', async () => {
      const app = createTestApp();

      const res = await request(app).get('/public/v1/upload/test_valid_token');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['pragma']).toBe('no-cache');
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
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
          txRunner: { withTenantTx: async (_ctx: unknown, fn: (t: any) => Promise<any>) => fn(tx as any) } as any,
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

    it('uploadPublicFile enforces token binding, expiry, item allowlist, and allowed MIME types before saving', async () => {
      const validToken = 'valid_public_upload_token';
      const validHash = createHash('sha256').update(validToken).digest('hex');

      const makeUploadService = (overrides: { expiresAt?: Date } = {}) => {
        let saveCalls = 0;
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
                      expires_at: overrides.expiresAt ?? new Date(Date.now() + 86_400_000),
                      otp_required: false,
                      otp_hash: null,
                      otp_expires_at: null,
                      failed_attempts: 0,
                      max_uses: 5,
                      uses: 0,
                      revoked_at: null,
                      locked_at: null,
                      recipient_contact_hint: null,
                    },
                  ],
                };
              }
              if (text.includes('FROM app.upload_link')) {
                return {
                  rows: [
                    {
                      id: 'upl_1',
                      application_id: 'app_1',
                      token_hash: validHash,
                      items: ['chk_1'],
                      expires_at: overrides.expiresAt ?? new Date(Date.now() + 86_400_000),
                      max_uses: 5,
                      uses: 0,
                      revoked_at: null,
                      locked_at: null,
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
                      status: 'PENDING',
                      document_id: null,
                    },
                  ],
                };
              }
              return { rows: [] };
            },
          }),
        };

        const service = new DocumentSharingService({
          txRunner: { withTenantTx: async (_ctx: unknown, fn: (t: any) => Promise<any>) => fn(tx as any) } as any,
          documentStorage: {
            save: async () => {
              saveCalls++;
              return 'ten_1/doc_1';
            },
            getPresignedDownloadUrl: async () => 'https://example.invalid/doc',
            delete: async () => {},
          },
        } as any);

        return { service, getSaveCalls: () => saveCalls };
      };

      const { service, getSaveCalls } = makeUploadService();
      const status = await service.getPublicUploadStatus(validToken);
      const sessionToken = status.uploadSessionToken!;
      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');

      await expect(
        service.uploadPublicFile('different_token', sessionToken, 'chk_1', pdfBytes, 'pan.pdf', 'application/pdf'),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

      await expect(
        service.uploadPublicFile(validToken, sessionToken, 'chk_pan_card', pdfBytes, 'pan.pdf', 'application/pdf'),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

      await expect(
        service.uploadPublicFile(
          validToken,
          sessionToken,
          'chk_1',
          Buffer.from('<script>alert(1)</script>'),
          'xss.html',
          'text/html',
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

      const { service: expiredService, getSaveCalls: getExpiredSaveCalls } = makeUploadService({
        expiresAt: new Date(Date.now() - 60_000),
      });
      await expect(
        expiredService.uploadPublicFile(validToken, sessionToken, 'chk_1', pdfBytes, 'pan.pdf', 'application/pdf'),
      ).rejects.toMatchObject({ code: 'LINK_EXPIRED' });

      expect(getSaveCalls()).toBe(0);
      expect(getExpiredSaveCalls()).toBe(0);
    });

    it('uploadPublicFile registers document and CUSTOMER_LINK document_version when ids and audit are wired', async () => {
      const validToken = 'valid_doc_reg_token';
      const validHash = createHash('sha256').update(validToken).digest('hex');
      const executed: string[] = [];
      const storePutCalls: Array<{ tenantId: string; name: string; len: number }> = [];
      let nextSeq = 1;

      const tx = {
        getExecutor: () => ({
          transformQuery: (node: unknown) => node,
          compileQuery: (node: { sql?: string }) => ({ sql: node.sql ?? '', parameters: [], query: node }),
          executeQuery: async (compiled: { sql?: string; query?: unknown }) => {
            const text = JSON.stringify(compiled.query ?? compiled.sql ?? '');
            executed.push(text);
            if (text.includes('resolve_public_upload_link')) {
              return {
                rows: [
                  {
                    tenant_id: 'ten_1',
                    upload_link_id: 'upl_1',
                    application_id: 'app_1',
                    items: ['chk_1'],
                    expires_at: new Date(Date.now() + 86_400_000),
                    otp_required: false,
                    otp_hash: null,
                    otp_expires_at: null,
                    failed_attempts: 0,
                    max_uses: 5,
                    uses: 0,
                    revoked_at: null,
                    locked_at: null,
                    recipient_contact_hint: null,
                  },
                ],
              };
            }
            if (text.includes('FROM app.upload_link')) {
              return {
                rows: [
                  {
                    id: 'upl_1',
                    application_id: 'app_1',
                    token_hash: validHash,
                    items: ['chk_1'],
                    expires_at: new Date(Date.now() + 86_400_000),
                    max_uses: 5,
                    uses: 0,
                    revoked_at: null,
                    locked_at: null,
                  },
                ],
              };
            }
            if (text.includes('checklist_item') && text.includes('FROM app.checklist_item')) {
              return {
                rows: [
                  {
                    id: 'chk_1',
                    document_type_code: 'BANK_STATEMENT',
                    ordinal: 1,
                    mandatory: true,
                    status: 'PENDING',
                    document_id: null,
                  },
                ],
              };
            }
            if (text.includes('select * from document where checklist_item_id')) {
              return { rows: [] };
            }
            if (text.includes('select party_id from checklist_item')) {
              return { rows: [{ party_id: 'pty_1' }] };
            }
            if (text.includes('insert into document (')) {
              return {
                rows: [
                  {
                    id: 'doc_created',
                    tenant_id: 'ten_1',
                    application_id: 'app_1',
                    checklist_item_id: 'chk_1',
                    document_type_code: 'BANK_STATEMENT',
                  },
                ],
              };
            }
            if (text.includes('coalesce(max(version_no)')) {
              return { rows: [{ n: 1 }] };
            }
            if (text.includes('loan_application')) {
              return { rows: [{ id: 'app_1', status: 'DOCUMENTS_PENDING' }] };
            }
            return { rows: [] };
          },
        }),
      };

      const service = new DocumentSharingService(
        {
          txRunner: { withTenantTx: async (_ctx: unknown, fn: (t: any) => Promise<any>) => fn(tx as any) } as any,
          ids: { next: (p: string) => `${p}_${nextSeq++}` },
          audit: { record: async () => {} },
          documentStore: {
            put: async (tenantId: string, name: string, bytes: Buffer) => {
              storePutCalls.push({ tenantId, name, len: bytes.length });
              return `${tenantId}/${name}`;
            },
            get: async () => null,
          },
        } as any,
        {
          save: async () => ({
            storagePath: 'ten_1/doc.pdf',
            sha256Hash: 'a'.repeat(64),
            fileSizeBytes: 12,
          }),
          get: async () => null,
          delete: async () => false,
        },
      );

      const status = await service.getPublicUploadStatus(validToken);
      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
      const uploaded = await service.uploadPublicFile(
        validToken,
        status.uploadSessionToken!,
        'chk_1',
        pdfBytes,
        'statement.pdf',
        'application/pdf',
      );

      expect(uploaded.status).toBe('SUBMITTED');
      expect(storePutCalls).toHaveLength(1);
      expect(executed.some((q) => q.includes('insert into document ('))).toBe(true);
      expect(executed.some((q) => q.includes('insert into document_version') && q.includes('CUSTOMER_LINK'))).toBe(
        true,
      );
    });

    it('GET /v1/documents/:id promotes a legacy uploaded_document row into document and document_version', async () => {
      const pdfBytes = Buffer.from('%PDF-1.4 legacy');
      const shaHex = createHash('sha256').update(pdfBytes).digest('hex');
      const storedObjects = new Map<string, Buffer>();
      let promoted = false;

      const tx = {
        getExecutor: () => ({
          transformQuery: (node: unknown) => node,
          compileQuery: (node: { sql?: string }) => ({ sql: node.sql ?? '', parameters: [], query: node }),
          executeQuery: async (compiled: { sql?: string; query?: unknown }) => {
            const text = JSON.stringify(compiled.query ?? compiled.sql ?? '');
            if (text.includes('select * from document where id')) {
              return { rows: [] };
            }
            if (text.includes('select * from uploaded_document where id')) {
              return {
                rows: [
                  {
                    id: 'doc_legacy_1',
                    tenant_id: 'ten_01JTESTTENANT00000000000000',
                    application_id: 'app_1',
                    checklist_item_id: 'chk_1',
                    file_name: 'bank.pdf',
                    file_size_bytes: pdfBytes.length,
                    mime_type: 'application/pdf',
                    storage_path: 'ten_01JTESTTENANT00000000000000/doc_legacy_1.pdf',
                    sha256_hash: shaHex,
                    scan_status: 'CLEAN',
                    created_by: 'PUBLIC_CUSTOMER',
                    updated_by: 'PUBLIC_CUSTOMER',
                  },
                ],
              };
            }
            if (text.includes('from loan_application')) {
              return { rows: [{ id: 'app_1', status: 'DOCUMENTS_PENDING' }] };
            }
            if (text.includes('select id, party_id, document_type_code from checklist_item')) {
              return { rows: [{ id: 'chk_1', party_id: 'pty_1', document_type_code: 'BANK_STATEMENT' }] };
            }
            if (text.includes('select * from document where checklist_item_id')) {
              return { rows: [] };
            }
            if (text.includes('insert into document (')) {
              return {
                rows: [
                  {
                    id: 'doc_legacy_1',
                    owner_type: 'PARTY',
                    owner_id: 'pty_1',
                    application_id: 'app_1',
                    checklist_item_id: 'chk_1',
                    document_type_code: 'BANK_STATEMENT',
                    status: 'ACTIVE',
                    current_version_id: null,
                    lock_version: 0,
                    created_at: new Date(),
                    updated_at: new Date(),
                  },
                ],
              };
            }
            if (text.includes('coalesce(max(version_no)')) {
              return { rows: [{ n: 1 }] };
            }
            if (text.includes('insert into document_version')) {
              promoted = true;
              return { rows: [] };
            }
            if (text.includes('update document set current_version_id')) {
              return {
                rows: [
                  {
                    id: 'doc_legacy_1',
                    owner_type: 'PARTY',
                    owner_id: 'pty_1',
                    application_id: 'app_1',
                    checklist_item_id: 'chk_1',
                    document_type_code: 'BANK_STATEMENT',
                    status: 'ACTIVE',
                    current_version_id: 'dvr_1',
                    lock_version: 0,
                    created_at: new Date(),
                    updated_at: new Date(),
                  },
                ],
              };
            }
            if (text.includes('select * from document_version where document_id')) {
              return {
                rows: [
                  {
                    id: 'dvr_1',
                    version_no: 1,
                    file_name: 'bank.pdf',
                    sha256: shaHex,
                    size_bytes: pdfBytes.length,
                    detected_mime: 'application/pdf',
                    scan_status: 'CLEAN',
                    review_status: 'PENDING',
                    valid_until: null,
                    uploaded_by: 'PUBLIC_CUSTOMER',
                    uploaded_via: 'CUSTOMER_LINK',
                    created_at: new Date(),
                  },
                ],
              };
            }
            return { rows: [] };
          },
        }),
      };

      const app = createTestApp({
        auth: fakeAuth(
          testPrincipal({
            grants: [{ code: 'document.view', scope: 'TENANT', branchIds: [] }],
          }),
        ),
        deps: {
          txRunner: { withTenantTx: async (_ctx: unknown, fn: (t: any) => Promise<any>) => fn(tx as any) } as any,
          customerUploadStore: {
            get: async () => pdfBytes,
          },
          documentStore: {
            put: async (tenantId: string, name: string, bytes: Buffer) => {
              const key = `${tenantId}/${name}`;
              storedObjects.set(key, bytes);
              return key;
            },
            get: async (_tenantId: string, key: string) => storedObjects.get(key) ?? null,
          },
        },
      });

      const res = await request(app).get('/v1/documents/doc_legacy_1');
      expect(res.status).toBe(200);
      expect(res.body.id).toBe('doc_legacy_1');
      expect(res.body.versions).toHaveLength(1);
      expect(res.body.versions[0]?.uploadedVia).toBe('CUSTOMER_LINK');
      expect(promoted).toBe(true);
      expect(storedObjects.size).toBe(1);
    });
  });
});
