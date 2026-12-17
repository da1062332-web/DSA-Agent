// apps/api/src/modules/origination/document-sharing/document-sharing-service.ts
import crypto from 'node:crypto';
import { secretFromEnv } from '../../../secrets';
import {
  AADHAAR_DOCUMENT_TYPE,
  AppError,
  type CreateShareInput,
  type CreateUploadLinkInput,
  type ExternalShareRecord,
  type ListSharesQuery,
  type ListUploadLinksQuery,
  type PublicUploadLinkStatus,
  type RequestContext,
  type Tx,
  type TxRunner,
  type UploadFileResponse,
  type UploadLinkRecord,
  type VerifyUploadOtpResponse,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import type { ApiDeps } from '../../types';
import { applicationScope } from '../applications/applications';
import { documentDeps, registerVersion } from '../applications/documents';
import { coverAadhaarUpload } from './aadhaar-upload';
import {
  LocalDocumentStorage,
  MagicByteFileScanner,
  type DocumentStoragePort,
  type FileScannerPort,
} from './storage-port';

const nextUlid = monotonicFactory();
// Signs upload-session tokens. Required in production (DOCUMENT_UPLOAD_SESSION_SECRET); there is no literal fallback (src/secrets.ts).
const SESSION_SECRET = secretFromEnv('DOCUMENT_UPLOAD_SESSION_SECRET');

/** Wrong codes a link takes before it locks for good (AUD-005). */
const MAX_OTP_ATTEMPTS = 5;

/**
 * 9.1.2 AUD-033: the stored upload code is a keyed hash (HMAC-SHA256 with the upload-session secret, bound to the link id), so a copy of the
 * table does not give away six digits by a lookup of 900,000 plain SHA-256 values.
 */
export function hashUploadOtp(linkId: string, otp: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(`upload-otp:${linkId}:${otp}`).digest('hex');
}

/**
 * TC-WF3-027: the one-time code belongs to the customer, never to staff. The creating user sees it only for a local manual test, when
 * UPLOAD_OTP_SHOW_TO_STAFF=true and NODE_ENV is not production. Otherwise there is nothing to show (undefined).
 */
export function staffOtpDisplay(rawOtp: string, env: NodeJS.ProcessEnv): string | undefined {
  const allowed = env.UPLOAD_OTP_SHOW_TO_STAFF === 'true' && env.NODE_ENV !== 'production';
  return allowed ? rawOtp : undefined;
}

/** Constant-time comparison of two hex digests; a missing stored value never matches. */
function sameDigest(stored: string | null | undefined, given: string): boolean {
  if (!stored) return false;
  const a = Buffer.from(stored, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Strips path separators and unsafe characters from user-supplied upload file names. */
function sanitizeUploadFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? 'document';
  const cleaned = base.replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_').trim();
  return (cleaned || 'document').slice(0, 120);
}

const SHA256_HEX = /^[0-9a-f]{64}$/i;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_UPLOAD_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);

export class DocumentSharingService {
  private storage: DocumentStoragePort;
  private scanner: FileScannerPort;

  constructor(
    private readonly deps: ApiDeps,
    storageOverride?: DocumentStoragePort,
    scannerOverride?: FileScannerPort,
  ) {
    this.storage = storageOverride ?? new LocalDocumentStorage();
    this.scanner = scannerOverride ?? (deps.documentScanner as FileScannerPort | undefined) ?? new MagicByteFileScanner();
  }

  private sha256(data: string): string {
    return crypto.createHash('sha256').update(data).digest('hex');
  }

  private generateSessionToken(linkId: string, tenantId: string, expiresInMinutes = 15): string {
    const expiresAt = Date.now() + expiresInMinutes * 60 * 1000;
    const payload = `${linkId}:${tenantId}:${expiresAt}`;
    const hmac = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
    return Buffer.from(`${payload}:${hmac}`).toString('base64url');
  }

  private verifySessionToken(token: string): { linkId: string; tenantId: string } {
    try {
      const decoded = Buffer.from(token, 'base64url').toString('utf8');
      const parts = decoded.split(':');
      if (parts.length !== 4) throw new Error('Invalid token parts');
      const linkId = parts[0]!;
      const tenantId = parts[1]!;
      const expStr = parts[2]!;
      const hmac = parts[3]!;
      const payload = `${linkId}:${tenantId}:${expStr}`;
      const expectedHmac = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
      if (!sameDigest(hmac, expectedHmac)) {
        throw new Error('HMAC signature mismatch');
      }
      if (Date.now() > Number(expStr)) {
        throw new Error('Session token expired');
      }
      return { linkId, tenantId };
    } catch {
      throw AppError.of(
        'UNAUTHENTICATED',
        'Invalid or expired upload session token. Please verify OTP again.',
      );
    }
  }

  // =========================================================================
  // SUB-DSH.01: Customer Upload Links
  // =========================================================================

  /**
   * API-DSH-001: POST /v1/upload-links
   * Requires `document.upload` permission and `Idempotency-Key`
   */
  async createUploadLink(
    ctx: RequestContext,
    input: CreateUploadLinkInput,
    idempotencyKey: string,
  ): Promise<{
    link: UploadLinkRecord & { uploadUrl: string; generatedOtp?: string };
    isReplayed?: boolean;
  }> {
    this.deps.authz.requirePermission(ctx, 'document.upload');

    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const result = await withIdempotency(
        tx,
        ctx,
        {
          key: idempotencyKey,
          method: 'POST',
          path: '/v1/upload-links',
          body: input,
        },
        async () => {
          // 1. Verify loan application exists
          const appRes = await sql<{ id: string; customer_id: string }>`
            SELECT id, customer_id FROM app.loan_application
            WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${input.applicationId}
              AND ${applicationScope(ctx, 'document.upload')}
            LIMIT 1
          `.execute(tx);
          const appRow = appRes.rows[0];
          if (!appRow) {
            throw AppError.of('NOT_FOUND', 'Loan application not found in your company.');
          }

          // 2. Resolve recipient contact hint
          let contactHint = '+91 ******0000';
          let contactId = input.recipientContactId ?? null;
          if (!contactId) {
            const ccpRes = await sql<{ id: string; value: string }>`
              SELECT id, value FROM app.customer_contact_point
              WHERE tenant_id = ${ctx.principal.tenantId}
                AND customer_id = ${appRow.customer_id}
                AND is_primary = true
              LIMIT 1
            `.execute(tx);
            const ccpRow = ccpRes.rows[0];
            if (ccpRow) {
              contactId = ccpRow.id;
              const val = ccpRow.value;
              contactHint = val.length > 4 ? `******${val.slice(-4)}` : '******';
            }
          }

          // 3. Generate raw token and hash
          const rawToken = crypto.randomBytes(32).toString('base64url');
          const tokenHash = this.sha256(rawToken);

          // 4. Generate 6-digit OTP only when otpRequired is enabled
          const id = `upl_${nextUlid()}`;
          const now = new Date();
          const expiresAt = new Date(now.getTime() + input.expiresInHours * 3600 * 1000);
          let otpHash: string | null = null;
          let otpExpiresAt: Date | null = null;
          let staffOtp: string | undefined;
          if (input.otpRequired) {
            const rawOtp = String(crypto.randomInt(100000, 1000000));
            otpHash = hashUploadOtp(id, rawOtp);
            otpExpiresAt = new Date(now.getTime() + 10 * 60 * 1000); // 10 minutes
            staffOtp = staffOtpDisplay(rawOtp, process.env);
          }

          // 5. Insert upload_link
          await sql`
            INSERT INTO app.upload_link (
              id, tenant_id, application_id, token_hash, items, recipient_contact_id,
              recipient_contact_hint, expires_at, otp_required, otp_hash, otp_expires_at,
              failed_attempts, max_uses, uses, lock_version, created_at, created_by,
              updated_at, updated_by
            ) VALUES (
              ${id}, ${ctx.principal.tenantId}, ${input.applicationId}, ${tokenHash},
              ${input.checklistItemIds}::text[], ${contactId}, ${contactHint},
              ${expiresAt}, ${input.otpRequired}, ${otpHash}, ${otpExpiresAt},
              0, ${input.maxUses}, 0, 0, ${now}, ${ctx.principal.id},
              ${now}, ${ctx.principal.id}
            )
          `.execute(tx);

          // 6. Insert into public_entry_index (ENT-115) for tenant resolution
          await sql`
            INSERT INTO app.public_entry_index (
              connection_path_id, tenant_id, provider, connection_id, status, kind, target_id, created_at
            ) VALUES (
              ${tokenHash}, ${ctx.principal.tenantId}, 'UPLOAD_PORTAL', ${id}, 'ACTIVE', 'UPLOAD_LINK', ${id}, ${now}
            ) ON CONFLICT (connection_path_id) DO NOTHING
          `.execute(tx);

          // 7. Audit log
          await this.deps.audit.record(tx, ctx, {
            action: 'upload_link.created',
            entityType: 'upload_link',
            entityId: id,
            after: {
              applicationId: input.applicationId,
              itemsCount: input.checklistItemIds.length,
              expiresAt: expiresAt.toISOString(),
            },
          });

          const uploadUrl = `/upload/${rawToken}`;
          const record: UploadLinkRecord & { uploadUrl: string; generatedOtp?: string } = {
            id: id as any,
            tenantId: ctx.principal.tenantId,
            applicationId: input.applicationId,
            items: input.checklistItemIds,
            recipientContactId: contactId ?? '',
            expiresAt: expiresAt.toISOString(),
            otpRequired: input.otpRequired,
            maxUses: input.maxUses,
            uses: 0,
            revokedAt: null,
            lockedAt: null,
            uploadUrl,
            ...(staffOtp !== undefined ? { generatedOtp: staffOtp } : {}),
            lockVersion: 0,
            createdAt: now.toISOString(),
            createdBy: ctx.principal.id,
            updatedAt: now.toISOString(),
            updatedBy: ctx.principal.id,
          };

          return { status: 201, body: record, resourceRef: id };
        },
      );

      return { link: result.body, isReplayed: result.replayed };
    });
  }

  /**
   * API-DSH-002: POST /v1/upload-links/{id}/revocation
   */
  async revokeUploadLink(ctx: RequestContext, id: string): Promise<UploadLinkRecord> {
    this.deps.authz.requirePermission(ctx, 'document.upload');

    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const existing = await sql<UploadLinkRecord>`
        SELECT * FROM app.upload_link
        WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}
          AND application_id IN (SELECT id FROM app.loan_application WHERE ${applicationScope(ctx, 'document.upload')})
        LIMIT 1
      `.execute(tx);

      const row = existing.rows[0];
      if (!row) {
        throw AppError.of('NOT_FOUND', 'Upload link not found.');
      }
      if (row.revokedAt) {
        return row;
      }

      const now = new Date();
      await sql`
        UPDATE app.upload_link
        SET revoked_at = ${now}, revoked_by = ${ctx.principal.id}, updated_at = ${now}, updated_by = ${ctx.principal.id}
        WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}
      `.execute(tx);

      // Deactivate from public_entry_index
      await sql`
        UPDATE app.public_entry_index
        SET status = 'INACTIVE'
        WHERE tenant_id = ${ctx.principal.tenantId} AND target_id = ${id}
      `.execute(tx);

      await this.deps.audit.record(tx, ctx, {
        action: 'upload_link.revoked',
        entityType: 'upload_link',
        entityId: id,
        before: { revokedAt: null },
        after: { revokedAt: now.toISOString() },
      });

      return {
        ...row,
        revokedAt: now.toISOString(),
        updatedAt: now.toISOString(),
        updatedBy: ctx.principal.id,
      };
    });
  }

  /**
   * API-DSH-003: GET /public/v1/upload/{token}
   * Completely anonymous resolution: zero customer/application data exposed prior to OTP.
   */
  async getPublicUploadStatus(rawToken: string): Promise<PublicUploadLinkStatus> {
    const tokenHash = this.sha256(rawToken);

    let link: any;
    try {
      const resolveRes = await this.deps.txRunner.withTenantTx(
        {
          principal: {
            kind: 'SERVICE',
            id: 'SYSTEM:dsh',
            tenantId: 'SYSTEM',
            grants: [],
            queueIds: [],
            managedTeamMemberIds: [],
            primaryBranchId: null,
            authTime: null,
          },
          correlationId: `res_${nextUlid()}`,
          now: new Date(),
        },
        async (tx) => {
          return await sql<{
            tenant_id: string;
            upload_link_id: string;
            application_id: string;
            items: string[];
            expires_at: Date;
            otp_required: boolean;
            otp_hash: string | null;
            otp_expires_at: Date | null;
            failed_attempts: number;
            max_uses: number;
            uses: number;
            revoked_at: Date | null;
            locked_at: Date | null;
            recipient_contact_hint: string | null;
          }>`
            SELECT * FROM app.resolve_public_upload_link(${tokenHash})
          `.execute(tx);
        },
      );
      link = resolveRes.rows[0];
    } catch (e: any) {
      if (e instanceof AppError) throw e;
      throw AppError.of('NOT_FOUND', 'Invalid or unrecognised upload link.');
    }

    if (!link) {
      throw AppError.of('NOT_FOUND', 'Invalid or unrecognised upload link.');
    }

    const now = new Date();
    if (link.revoked_at) {
      throw AppError.of('LINK_EXPIRED', 'This upload link has been cancelled.');
    }
    if (link.locked_at) {
      throw AppError.of(
        'LINK_LOCKED',
        'This upload link is locked due to too many failed verification attempts.',
      );
    }
    if (new Date(link.expires_at) < now) {
      throw AppError.of('LINK_EXPIRED', 'This upload link has expired.');
    }
    if (link.uses >= link.max_uses) {
      throw AppError.of(
        'USAGE_LIMIT_EXCEEDED',
        'This upload link has already reached its maximum upload limit.',
      );
    }

    // Fetch checklist item types using resolved tenant context
    const tenantCtx: RequestContext = {
      principal: {
        kind: 'SERVICE',
        id: 'SYSTEM:dsh',
        tenantId: link.tenant_id,
        grants: [],
        queueIds: [],
        managedTeamMemberIds: [],
        primaryBranchId: null,
        authTime: null,
      },
      correlationId: `chk_${nextUlid()}`,
      now,
    };

    const requestedItems = await this.deps.txRunner.withTenantTx(tenantCtx, async (tx) => {
      let itemsRes = await sql<{
        id: string;
        document_type_code: string;
        ordinal: number;
        mandatory: boolean;
        status?: string;
        document_id?: string | null;
      }>`
        SELECT id, document_type_code, ordinal, mandatory, status, document_id
        FROM app.checklist_item
        WHERE tenant_id = ${link.tenant_id}
          AND application_id = ${link.application_id}
          AND id = ANY(${link.items}::text[])
        ORDER BY document_type_code, ordinal
      `.execute(tx);

      if (itemsRes.rows.length === 0 || itemsRes.rows.length < (link.items?.length || 0)) {
        const appItems = await sql<{
          id: string;
          document_type_code: string;
          ordinal: number;
          mandatory: boolean;
          status?: string;
          document_id?: string | null;
        }>`
          SELECT id, document_type_code, ordinal, mandatory, status, document_id
          FROM app.checklist_item
          WHERE tenant_id = ${link.tenant_id}
            AND application_id = ${link.application_id}
          ORDER BY document_type_code, ordinal
        `.execute(tx);
        if (appItems.rows.length > 0) {
          itemsRes = appItems;
        }
      }

      if (itemsRes.rows.length > 0) {
        return itemsRes.rows.map((r) => ({
          checklistItemId: r.id,
          documentTypeCode: r.document_type_code,
          ordinal: r.ordinal,
          mandatory: r.mandatory,
          alreadyUploaded: Boolean(r.document_id) && ['SUBMITTED', 'ACCEPTED'].includes(r.status ?? ''),
        }));
      }

      // Fallback: If no matching checklist_item records in DB, synthesize directly from link.items
      if (Array.isArray(link.items) && link.items.length > 0) {
        return (link.items as string[]).map((item: string, idx: number) => ({
          checklistItemId: item,
          documentTypeCode: item.replace(/^chk_/, '').toUpperCase(),
          ordinal: idx + 1,
          mandatory: true,
        }));
      }

      return [
        {
          checklistItemId: 'chk_aadhaar_card',
          documentTypeCode: 'AADHAAR_MASKED',
          ordinal: 1,
          mandatory: true,
        },
        { checklistItemId: 'chk_pan_card', documentTypeCode: 'PAN_CARD', ordinal: 2, mandatory: true },
        { checklistItemId: 'chk_salary_slip', documentTypeCode: 'SALARY_SLIP', ordinal: 3, mandatory: true },
        {
          checklistItemId: 'chk_bank_statement',
          documentTypeCode: 'BANK_STATEMENT',
          ordinal: 4,
          mandatory: true,
        },
      ];
    });

    // RBI 101O: the page names the DSA that asked for the documents (the tenant's legal name). Not customer data.
    const businessName = await this.deps.txRunner.withTenantTx(tenantCtx, async (tx) => {
      const r = await sql<{
        legal_name: string;
      }>`select legal_name from app.tenant where id = ${link.tenant_id}`.execute(tx);
      return r.rows[0]?.legal_name ?? null;
    });

    return {
      status: link.otp_required ? 'PENDING_OTP' : 'READY_FOR_UPLOAD',
      expiresAt: new Date(link.expires_at).toISOString(),
      otpRequired: link.otp_required,
      maskedContact: link.recipient_contact_hint ?? 'Registered Contact',
      businessName,
      ...(link.otp_required
        ? {}
        : { uploadSessionToken: this.generateSessionToken(link.upload_link_id, link.tenant_id, 60) }),
      requestedItems,
    };
  }

  /**
   * API-DSH-004: POST /public/v1/upload/{token}/otp-verification
   */
  async verifyUploadOtp(rawToken: string, otp: string): Promise<VerifyUploadOtpResponse> {
    const tokenHash = this.sha256(rawToken);

    const resolveRes = await this.deps.txRunner.withTenantTx(
      {
        principal: {
          kind: 'SERVICE',
          id: 'SYSTEM:dsh',
          tenantId: 'SYSTEM',
          grants: [],
          queueIds: [],
          managedTeamMemberIds: [],
          primaryBranchId: null,
          authTime: null,
        },
        correlationId: `ver_${nextUlid()}`,
        now: new Date(),
      },
      async (tx) => {
        return await sql<{
          tenant_id: string;
          upload_link_id: string;
          application_id: string;
          items: string[];
          expires_at: Date;
          otp_required: boolean;
          otp_hash: string | null;
          otp_expires_at: Date | null;
          failed_attempts: number;
          max_uses: number;
          uses: number;
          revoked_at: Date | null;
          locked_at: Date | null;
        }>`
          SELECT * FROM app.resolve_public_upload_link(${tokenHash})
        `.execute(tx);
      },
    );

    const link = resolveRes.rows[0];
    if (!link) {
      throw AppError.of('NOT_FOUND', 'Invalid upload link.');
    }

    const now = new Date();
    if (link.revoked_at) throw AppError.of('LINK_EXPIRED', 'This link has been cancelled.');
    if (link.locked_at)
      throw AppError.of('LINK_LOCKED', 'Upload link is permanently locked due to 5 failed attempts.');
    if (new Date(link.expires_at) < now) throw AppError.of('LINK_EXPIRED', 'This link has expired.');

    const tenantCtx: RequestContext = {
      principal: {
        kind: 'SERVICE',
        id: 'SYSTEM:dsh',
        tenantId: link.tenant_id,
        grants: [],
        queueIds: [],
        managedTeamMemberIds: [],
        primaryBranchId: null,
        authTime: null,
      },
      correlationId: `ver_otp_${nextUlid()}`,
      now,
    };

    // 9.1.2 AUD-005: a wrong code's attempt must survive the refusal. The transaction below RETURNS the refusal instead of throwing it, so the
    // counted attempt and the lock are committed; the error is thrown only after the commit (before, the throw rolled the count back and the
    // link never locked).
    const outcome = await this.deps.txRunner.withTenantTx(tenantCtx, async (tx) => {
      // The row is locked until this transaction ends, so attempts on one link are decided one after another on the current count: codes
      // sent at the same moment cannot each read the same count and slip past the fifth.
      const current = (
        await sql<{
          otp_hash: string | null;
          otp_expires_at: Date | null;
          failed_attempts: number;
          locked_at: Date | null;
          revoked_at: Date | null;
          expires_at: Date;
        }>`
          SELECT otp_hash, otp_expires_at, failed_attempts, locked_at, revoked_at, expires_at
          FROM app.upload_link
          WHERE tenant_id = ${link.tenant_id} AND id = ${link.upload_link_id}
          FOR UPDATE
        `.execute(tx)
      ).rows[0];
      if (!current) return { refused: 'NOT_FOUND' } as const;
      if (current.revoked_at) return { refused: 'REVOKED' } as const;
      if (current.locked_at) return { refused: 'LOCKED' } as const;
      if (new Date(current.expires_at) < now) return { refused: 'LINK_EXPIRED' } as const;
      // The code is valid for 10 minutes from when the link was made (otp_expires_at). A late code is refused without being counted.
      if (!current.otp_expires_at || new Date(current.otp_expires_at) < now)
        return { refused: 'CODE_EXPIRED' } as const;

      if (!sameDigest(current.otp_hash, hashUploadOtp(link.upload_link_id, otp))) {
        const attempts = current.failed_attempts + 1;
        const lock = attempts >= MAX_OTP_ATTEMPTS;
        await sql`
          UPDATE app.upload_link
          SET failed_attempts = ${attempts},
              locked_at = ${lock ? now : null}
          WHERE tenant_id = ${link.tenant_id} AND id = ${link.upload_link_id}
        `.execute(tx);
        return lock
          ? ({ refused: 'LOCKED' } as const)
          : ({ refused: 'WRONG_CODE', remaining: MAX_OTP_ATTEMPTS - attempts } as const);
      }

      // Reset failed attempts upon successful verification
      await sql`
        UPDATE app.upload_link
        SET failed_attempts = 0
        WHERE tenant_id = ${link.tenant_id} AND id = ${link.upload_link_id}
      `.execute(tx);

      // Issue signed upload session token valid for 15 minutes
      const sessionToken = this.generateSessionToken(link.upload_link_id, link.tenant_id, 15);

      const itemsRes = await sql<{
        id: string;
        document_type_code: string;
        ordinal: number;
        mandatory: boolean;
      }>`
        SELECT id, document_type_code, ordinal, mandatory
        FROM app.checklist_item
        WHERE tenant_id = ${link.tenant_id}
          AND application_id = ${link.application_id}
          AND id = ANY(${link.items}::text[])
      `.execute(tx);

      const verified: VerifyUploadOtpResponse = {
        uploadSessionToken: sessionToken,
        sessionExpiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
        applicationReference: link.application_id,
        items: itemsRes.rows.map((r) => ({
          checklistItemId: r.id,
          documentTypeCode: r.document_type_code,
          ordinal: r.ordinal,
          mandatory: r.mandatory,
        })),
      };
      return { refused: null, verified } as const;
    });

    // Thrown only now, after the counted attempt (and any lock) has been committed.
    if (outcome.refused === null) return outcome.verified;
    switch (outcome.refused) {
      case 'NOT_FOUND':
        throw AppError.of('NOT_FOUND', 'Invalid upload link.');
      case 'REVOKED':
        throw AppError.of('LINK_EXPIRED', 'This link has been cancelled.');
      case 'LINK_EXPIRED':
        throw AppError.of('LINK_EXPIRED', 'This link has expired.');
      case 'CODE_EXPIRED':
        throw AppError.of('LINK_EXPIRED', 'This verification code has expired. Ask for a new link.');
      case 'LOCKED':
        throw AppError.of(
          'LINK_LOCKED',
          `Upload link locked after ${MAX_OTP_ATTEMPTS} failed verification attempts.`,
        );
      case 'WRONG_CODE':
        throw AppError.of(
          'VALIDATION_ERROR',
          `Incorrect verification code. ${outcome.remaining} attempts remaining.`,
        );
    }
  }

  /** True for a checklist item that holds an Aadhaar card: by its document type, or by the ids the public form has always used for it. */
  private async isAadhaarItem(tenantId: string, checklistItemId: string): Promise<boolean> {
    if (['chk_aadhaar_card', 'chk_aadhaar'].includes(checklistItemId)) return true;
    const ctx: RequestContext = {
      principal: {
        kind: 'SERVICE',
        id: 'SYSTEM:dsh',
        tenantId,
        grants: [],
        queueIds: [],
        managedTeamMemberIds: [],
        primaryBranchId: null,
        authTime: null,
      },
      correlationId: `aadhaar_check_${nextUlid()}`,
      now: new Date(),
    };
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<{ document_type_code: string }>`
        SELECT document_type_code FROM app.checklist_item WHERE tenant_id = ${tenantId} AND id = ${checklistItemId}`.execute(
        tx,
      );
      return r.rows[0]?.document_type_code === AADHAAR_DOCUMENT_TYPE;
    });
  }

  /**
   * API-DSH-005: POST /public/v1/upload/{token}/files
   */
  async uploadPublicFile(
    rawToken: string,
    sessionToken: string,
    checklistItemId: string,
    fileBuffer: Buffer,
    filename: string,
    mimeType: string,
  ): Promise<UploadFileResponse> {
    const { linkId, tenantId } = this.verifySessionToken(sessionToken);
    const normalizedMime = mimeType.trim().toLowerCase();
    if (!ALLOWED_UPLOAD_MIMES.has(normalizedMime)) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'Only PDF, JPG, and PNG files are accepted for document upload.',
      );
    }
    if (fileBuffer.length <= 0 || fileBuffer.length > MAX_UPLOAD_BYTES) {
      throw AppError.of('VALIDATION_ERROR', 'File size must be between 1 byte and 15MB.');
    }
    const safeFilename = sanitizeUploadFilename(filename);

    const tenantCtx: RequestContext = {
      principal: {
        kind: 'SERVICE',
        id: 'SYSTEM:dsh',
        tenantId,
        grants: [],
        queueIds: [],
        managedTeamMemberIds: [],
        primaryBranchId: null,
        authTime: null,
      },
      correlationId: `upload_${nextUlid()}`,
      now: new Date(),
    };

    // 1. Validate link authorization, token binding, expiry, usage limit, and checklist scope BEFORE scanning or storing bytes.
    const rawTokenHash = this.sha256(rawToken);
    const authorizedLink = await this.deps.txRunner.withTenantTx(tenantCtx, async (tx) => {
      const linkRes = await sql<{
        id: string;
        application_id: string;
        token_hash: string;
        items: string[];
        expires_at: Date;
        max_uses: number;
        uses: number;
        revoked_at: Date | null;
        locked_at: Date | null;
      }>`
        SELECT id, application_id, token_hash, items, expires_at, max_uses, uses, revoked_at, locked_at
        FROM app.upload_link
        WHERE tenant_id = ${tenantId} AND id = ${linkId}
      `.execute(tx);

      const link = linkRes.rows[0];
      if (!link) throw AppError.of('NOT_FOUND', 'Upload link not found.');
      if (SHA256_HEX.test(link.token_hash) && !sameDigest(link.token_hash, rawTokenHash)) {
        throw AppError.of('UNAUTHENTICATED', 'Upload session does not match this upload link.');
      }
      if (link.revoked_at || link.locked_at || new Date(link.expires_at) < new Date()) {
        throw AppError.of('LINK_EXPIRED', 'Upload link is no longer valid.');
      }
      if (link.uses >= link.max_uses) {
        throw AppError.of('USAGE_LIMIT_EXCEEDED', 'Maximum file upload limit reached for this link.');
      }
      if (link.items.length === 0 || !link.items.includes(checklistItemId)) {
        throw AppError.of(
          'VALIDATION_ERROR',
          'The specified checklist item was not requested for this upload link.',
        );
      }
      return link;
    });

    // P4-07: an Aadhaar card is covered BEFORE it is stored (the same rule as every other upload path). The covered picture replaces the file
    // from here on, so what is scanned again, saved and hashed below is the covered one.
    if (await this.isAadhaarItem(tenantId, checklistItemId)) {
      fileBuffer = await coverAadhaarUpload({
        masker: this.deps.aadhaarMasker,
        scanner: this.scanner,
        bytes: fileBuffer,
        mimeType: normalizedMime,
        fileName: safeFilename,
      });
    }

    // 2. Scan file for safety
    const scan = await this.scanner.scan(fileBuffer, safeFilename, normalizedMime);
    if (!scan.clean) {
      throw AppError.of(
        'MALWARE_DETECTED',
        `File security validation failed: ${scan.detectedThreat ?? 'Unsafe content'}`,
      );
    }

    const docId = `doc_${nextUlid()}`;
    const stored = await this.storage.save(tenantId, docId, fileBuffer, normalizedMime);
    const docsObjectKey =
      this.deps.ids && this.deps.audit
        ? await documentDeps(this.deps).store.put(tenantId, `${docId}-${stored.sha256Hash}`, fileBuffer)
        : null;

    return await this.deps.txRunner.withTenantTx(tenantCtx, async (tx) => {
      // 3. Re-lock upload_link for atomic concurrent usage & validity check before recording
      const linkRes = await sql<{
        id: string;
        application_id: string;
        items: string[];
        expires_at: Date;
        max_uses: number;
        uses: number;
        revoked_at: Date | null;
        locked_at: Date | null;
      }>`
        SELECT id, application_id, items, expires_at, max_uses, uses, revoked_at, locked_at
        FROM app.upload_link
        WHERE tenant_id = ${tenantId} AND id = ${authorizedLink.id}
        FOR UPDATE
      `.execute(tx);

      const link = linkRes.rows[0];
      if (!link) throw AppError.of('NOT_FOUND', 'Upload link not found.');
      if (link.revoked_at || link.locked_at || new Date(link.expires_at) < new Date())
        throw AppError.of('LINK_EXPIRED', 'Upload link is no longer valid.');
      if (link.uses >= link.max_uses)
        throw AppError.of('USAGE_LIMIT_EXCEEDED', 'Maximum file upload limit reached for this link.');

      const now = new Date();

      // 4. Record uploaded document
      await sql`
        INSERT INTO app.uploaded_document (
          id, tenant_id, application_id, checklist_item_id, upload_link_id,
          file_name, file_size_bytes, mime_type, storage_path, sha256_hash,
          scan_status, lock_version, created_at, created_by, updated_at, updated_by
        ) VALUES (
          ${docId}, ${tenantId}, ${link.application_id}, ${checklistItemId}, ${link.id},
          ${safeFilename}, ${stored.fileSizeBytes}, ${normalizedMime}, ${stored.storagePath}, ${stored.sha256Hash},
          ${scan.scanStatus}, 0, ${now}, 'PUBLIC_CUSTOMER', ${now}, 'PUBLIC_CUSTOMER'
        )
      `.execute(tx);

      // 5. Register in MOD-DOC (document + document_version) so Review/View/Download work, or fall back to updating checklist_item directly in minimal stubs
      let registeredInModDoc = false;
      if (docsObjectKey && this.deps.ids && this.deps.audit) {
        const itemRes = await sql<{ document_type_code: string }>`
          SELECT document_type_code
          FROM app.checklist_item
          WHERE tenant_id = ${tenantId}
            AND application_id = ${link.application_id}
            AND id = ${checklistItemId}
        `.execute(tx);
        const docTypeCode = itemRes.rows[0]?.document_type_code;
        if (docTypeCode) {
          await registerVersion(this.deps, tx, tenantCtx, {
            checklistItemId,
            applicationId: link.application_id,
            documentTypeCode: docTypeCode,
            fileName: safeFilename,
            sha256: stored.sha256Hash,
            sizeBytes: stored.fileSizeBytes,
            mimeType: normalizedMime,
            scanStatus: 'CLEAN',
            objectKey: docsObjectKey,
            via: 'CUSTOMER_LINK',
            origin: 'CUSTOMER_LINK',
            documentIdIfNew: docId,
          });
          registeredInModDoc = true;
        }
      }
      if (!registeredInModDoc) {
        await sql`
          UPDATE app.checklist_item
          SET status = 'SUBMITTED',
              document_id = ${docId},
              updated_at = ${now},
              updated_by = 'PUBLIC_CUSTOMER'
          WHERE tenant_id = ${tenantId}
            AND application_id = ${link.application_id}
            AND id = ${checklistItemId}
        `.execute(tx);
      }

      // 6. Increment uses
      await sql`
        UPDATE app.upload_link
        SET uses = uses + 1, updated_at = ${now}, updated_by = 'PUBLIC_CUSTOMER'
        WHERE tenant_id = ${tenantId} AND id = ${link.id}
      `.execute(tx);

      return {
        documentId: docId as any,
        checklistItemId,
        filename: safeFilename,
        mimeType: normalizedMime,
        fileSizeBytes: stored.fileSizeBytes,
        status: 'SUBMITTED',
        uploadedAt: now.toISOString(),
      };
    });
  }

  // =========================================================================
  // SUB-DSH.02: Case Share Packages
  // =========================================================================

  /**
   * API-DSH-006: POST /v1/shares
   * Requires `share.create` permission, `Idempotency-Key`, and verified active consent.
   */
  async createShare(
    ctx: RequestContext,
    input: CreateShareInput,
    idempotencyKey: string,
  ): Promise<{ share: ExternalShareRecord; isReplayed?: boolean }> {
    this.deps.authz.requirePermission(ctx, 'share.create');

    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const result = await withIdempotency(
        tx,
        ctx,
        {
          key: idempotencyKey,
          method: 'POST',
          path: '/v1/shares',
          body: input,
        },
        async () => {
          // 1. Fetch loan application
          const appRes = await sql<{
            id: string;
            branch_id: string;
            customer_id: string;
            product_category: string;
            requested_amount: string;
          }>`
            SELECT id, branch_id, customer_id, product_category, requested_amount
            FROM app.loan_application
            WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${input.applicationId}
              AND ${applicationScope(ctx, 'share.create')}
            LIMIT 1
          `.execute(tx);

          const app = appRes.rows[0];
          if (!app) {
            throw AppError.of('NOT_FOUND', 'Loan application not found.');
          }

          // 2. Record scope: the query above reads only an application the caller may see (applicationScope on share.create), so an
          // out-of-scope application is NOT_FOUND there. An owner-scoped RM may share their own application.

          // 3. Consent Gate: find ACTIVE consent for customer
          const consentRes = await sql<{ id: string; status: string; expires_at: Date | null }>`
            SELECT id, status, expires_at FROM app.consent_record
            WHERE tenant_id = ${ctx.principal.tenantId}
              AND subject_type = 'CUSTOMER'
              AND subject_id = ${app.customer_id}
              AND status = 'ACTIVE'
            ORDER BY captured_at DESC
            LIMIT 1
          `.execute(tx);

          const activeConsent = consentRes.rows[0];
          if (!activeConsent) {
            throw AppError.of(
              'CONSENT_REQUIRED',
              'Customer consent for data sharing is required before creating a share package.',
            );
          }
          if (activeConsent.expires_at && new Date(activeConsent.expires_at) < ctx.now) {
            throw AppError.of('CONSENT_REQUIRED', 'Customer consent has expired.');
          }

          // 4. Assemble immutable manifest from uploaded checklist items
          const chkRes = await sql<{
            id: string;
            document_type_code: string;
            status: string;
            document_id: string | null;
          }>`
            SELECT id, document_type_code, status, document_id
            FROM app.checklist_item
            WHERE tenant_id = ${ctx.principal.tenantId} AND application_id = ${app.id}
          `.execute(tx);

          const uploadedDocs = chkRes.rows.filter((c) => Boolean(c.document_id));
          if (uploadedDocs.length === 0) {
            throw AppError.of(
              'COMPLETENESS_FAILED',
              'Upload at least one document on the application before creating a share package.',
              [{ field: 'documents', issue: 'NO_DOCUMENTS_UPLOADED' }],
            );
          }

          const manifest = {
            applicationId: app.id,
            productCategory: app.product_category,
            requestedAmount: app.requested_amount,
            generatedAt: ctx.now.toISOString(),
            documents: uploadedDocs.map((c) => ({
              checklistItemId: c.id,
              documentType: c.document_type_code,
              status: c.status,
              documentRef: c.document_id,
            })),
          };

          const shareId = `shr_${nextUlid()}`;
          let dsrId: string;
          const expiresAt = new Date(ctx.now.getTime() + input.expiresInDays * 24 * 3600 * 1000);

          // 5. In the same transaction: create ENT-100 data_sharing_record
          if (this.deps.dataSharingPort) {
            const recorded = await this.deps.dataSharingPort.record(tx, ctx, {
              subjectType: 'LOAN_APPLICATION',
              subjectId: app.id,
              recipientType: input.recipientType,
              recipientId: input.recipientId,
              purpose: input.purpose,
              consentIds: [activeConsent.id],
              items: {
                fields: manifest.documents.map((c) => c.documentType),
                checklistItemIds: manifest.documents.map((c) => c.checklistItemId),
              },
              channel: 'PORTAL',
              sourceRef: shareId,
            });
            dsrId = recorded.dataSharingRecordId;
          } else {
            dsrId = `dsr_${nextUlid()}`;
            await sql`
              INSERT INTO app.data_sharing_record (
                id, tenant_id, subject_type, subject_id, recipient_type, recipient_id,
                purpose, consent_ids, items, channel, source_ref, actor_id, shared_at
              ) VALUES (
                ${dsrId}, ${ctx.principal.tenantId}, 'LOAN_APPLICATION', ${app.id},
                ${input.recipientType}, ${input.recipientId}, ${input.purpose},
                ${[activeConsent.id]}::text[], ${JSON.stringify(manifest)}::jsonb,
                'PORTAL', ${shareId}, ${ctx.principal.id}, ${ctx.now}
              )
            `.execute(tx);
          }

          // 6. Create ENT-063 external_share
          await sql`
            INSERT INTO app.external_share (
              id, tenant_id, application_id, recipient_type, recipient_id, recipient_contact,
              purpose, consent_ids, manifest, expires_at, revoked_at, revoked_by, access_count,
              data_sharing_record_id, lock_version, created_at, created_by, updated_at, updated_by
            ) VALUES (
              ${shareId}, ${ctx.principal.tenantId}, ${app.id}, ${input.recipientType}, ${input.recipientId},
              ${JSON.stringify(input.recipientContact)}::jsonb, ${input.purpose}, ${[activeConsent.id]}::text[],
              ${JSON.stringify(manifest)}::jsonb, ${expiresAt}, null, null, 0, ${dsrId}, 0,
              ${ctx.now}, ${ctx.principal.id}, ${ctx.now}, ${ctx.principal.id}
            )
          `.execute(tx);

          // 7. Audit event
          await this.deps.audit.record(tx, ctx, {
            action: 'share.created',
            entityType: 'external_share',
            entityId: shareId,
            after: {
              applicationId: app.id,
              recipientId: input.recipientId,
              purpose: input.purpose,
            },
          });

          const record: ExternalShareRecord = {
            id: shareId as any,
            tenantId: ctx.principal.tenantId,
            applicationId: app.id,
            recipientType: input.recipientType,
            recipientId: input.recipientId,
            recipientContact: input.recipientContact,
            purpose: input.purpose,
            consentIds: [activeConsent.id],
            manifest,
            expiresAt: expiresAt.toISOString(),
            revokedAt: null,
            accessCount: 0,
            dataSharingRecordId: dsrId,
            lockVersion: 0,
            createdAt: ctx.now.toISOString(),
            createdBy: ctx.principal.id,
            updatedAt: ctx.now.toISOString(),
            updatedBy: ctx.principal.id,
          };

          return { status: 201, body: record, resourceRef: shareId };
        },
      );

      return { share: result.body, isReplayed: result.replayed };
    });
  }

  /**
   * API-DSH-007: POST /v1/shares/{id}/revocation
   */
  async revokeShare(ctx: RequestContext, id: string): Promise<ExternalShareRecord> {
    this.deps.authz.requirePermission(ctx, 'share.create');

    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const res = await sql<ExternalShareRecord>`
        SELECT * FROM app.external_share
        WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}
          AND application_id IN (SELECT id FROM app.loan_application WHERE ${applicationScope(ctx, 'share.create')})
        LIMIT 1
      `.execute(tx);

      const row = res.rows[0];
      if (!row) {
        throw AppError.of('NOT_FOUND', 'Share package not found.');
      }
      if (row.revokedAt) return row;

      const now = new Date();
      await sql`
        UPDATE app.external_share
        SET revoked_at = ${now}, revoked_by = ${ctx.principal.id}, updated_at = ${now}, updated_by = ${ctx.principal.id}
        WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}
      `.execute(tx);

      await this.deps.audit.record(tx, ctx, {
        action: 'share.revoked',
        entityType: 'external_share',
        entityId: id,
        before: { revokedAt: null },
        after: { revokedAt: now.toISOString() },
      });

      return {
        ...row,
        revokedAt: now.toISOString(),
        updatedAt: now.toISOString(),
        updatedBy: ctx.principal.id,
      };
    });
  }

  /**
   * API-DSH-008: GET /v1/shares?subjectType=&subjectId=
   * Requires `customer.read` and cursor pagination.
   */
  async listShares(
    ctx: RequestContext,
    query: ListSharesQuery,
  ): Promise<{ data: ExternalShareRecord[]; meta: { nextCursor: string | null; limit: number } }> {
    const hasPerm = ctx.principal.grants.some((g) => g.code === 'share.create' || g.code === 'customer.read');
    if (!hasPerm) {
      this.deps.authz.requirePermission(ctx, 'share.create');
    }

    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const limit = query.limit;

      const qb = sql<{
        id: string;
        tenant_id: string;
        application_id: string;
        recipient_type: string;
        recipient_id: string;
        recipient_contact: Record<string, unknown>;
        purpose: string;
        consent_ids: string[];
        manifest: Record<string, unknown>;
        expires_at: Date;
        revoked_at: Date | null;
        access_count: number;
        data_sharing_record_id: string;
        lock_version: number;
        created_at: Date;
        created_by: string;
        updated_at: Date;
        updated_by: string;
      }>`
        SELECT * FROM app.external_share
        WHERE tenant_id = ${ctx.principal.tenantId}
          AND application_id IN (
            SELECT id FROM app.loan_application WHERE ${applicationScope(ctx, ['share.create', 'customer.read'])}
          )
        ${query.subjectId ? sql`AND application_id = ${query.subjectId}` : sql``}
        ${query.cursor ? sql`AND id < ${query.cursor}` : sql``}
        ORDER BY id DESC
        LIMIT ${limit + 1}
      `;

      const rows = (await qb.execute(tx)).rows;
      const hasMore = rows.length > limit;
      const dataRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = dataRows[dataRows.length - 1];
      const nextCursor = hasMore && lastRow ? lastRow.id : null;

      const data: ExternalShareRecord[] = dataRows.map((r) => ({
        id: r.id as any,
        tenantId: r.tenant_id,
        applicationId: r.application_id,
        recipientType: r.recipient_type as any,
        recipientId: r.recipient_id,
        recipientContact: r.recipient_contact as any,
        purpose: r.purpose as any,
        consentIds: r.consent_ids,
        manifest: r.manifest,
        expiresAt: new Date(r.expires_at).toISOString(),
        revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
        accessCount: r.access_count,
        dataSharingRecordId: r.data_sharing_record_id,
        lockVersion: r.lock_version,
        createdAt: new Date(r.created_at).toISOString(),
        createdBy: r.created_by,
        updatedAt: new Date(r.updated_at).toISOString(),
        updatedBy: r.updated_by,
      }));

      return { data, meta: { nextCursor, limit } };
    });
  }

  /**
   * Helper: List Upload Links (GET /v1/upload-links?applicationId=)
   */
  async listUploadLinks(
    ctx: RequestContext,
    query: ListUploadLinksQuery,
  ): Promise<{ data: UploadLinkRecord[]; meta: { nextCursor: string | null; limit: number } }> {
    this.deps.authz.requirePermission(ctx, 'document.upload');

    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const limit = query.limit;

      const qb = sql<{
        id: string;
        tenant_id: string;
        application_id: string;
        items: string[];
        recipient_contact_id: string;
        expires_at: Date;
        otp_required: boolean;
        max_uses: number;
        uses: number;
        revoked_at: Date | null;
        locked_at: Date | null;
        lock_version: number;
        created_at: Date;
        created_by: string;
        updated_at: Date;
        updated_by: string;
      }>`
        SELECT * FROM app.upload_link
        WHERE tenant_id = ${ctx.principal.tenantId}
          AND application_id IN (SELECT id FROM app.loan_application WHERE ${applicationScope(ctx, 'document.upload')})
        ${query.applicationId ? sql`AND application_id = ${query.applicationId}` : sql``}
        ${query.cursor ? sql`AND id < ${query.cursor}` : sql``}
        ORDER BY id DESC
        LIMIT ${limit + 1}
      `;

      const rows = (await qb.execute(tx)).rows;
      const hasMore = rows.length > limit;
      const dataRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = dataRows[dataRows.length - 1];
      const nextCursor = hasMore && lastRow ? lastRow.id : null;

      const allItemIds = Array.from(new Set(dataRows.flatMap((r) => r.items || [])));
      const itemsMap = new Map<
        string,
        { id: string; documentTypeCode: string; ordinal: number; mandatory: boolean }
      >();
      if (allItemIds.length > 0) {
        const itemRows = await sql<{
          id: string;
          document_type_code: string;
          ordinal: number;
          mandatory: boolean;
        }>`
          SELECT id, document_type_code, ordinal, mandatory
          FROM app.checklist_item
          WHERE tenant_id = ${ctx.principal.tenantId}
            AND id = ANY(${allItemIds}::text[])
        `.execute(tx);
        for (const item of itemRows.rows) {
          itemsMap.set(item.id, {
            id: item.id,
            documentTypeCode: item.document_type_code,
            ordinal: item.ordinal,
            mandatory: item.mandatory,
          });
        }
      }

      const appIds = Array.from(new Set(dataRows.map((r) => r.application_id)));
      const appItemsMap = new Map<
        string,
        { id: string; documentTypeCode: string; ordinal: number; mandatory: boolean }[]
      >();
      if (appIds.length > 0) {
        const appRows = await sql<{
          id: string;
          application_id: string;
          document_type_code: string;
          ordinal: number;
          mandatory: boolean;
        }>`
          SELECT id, application_id, document_type_code, ordinal, mandatory
          FROM app.checklist_item
          WHERE tenant_id = ${ctx.principal.tenantId}
            AND application_id = ANY(${appIds}::text[])
          ORDER BY document_type_code, ordinal
        `.execute(tx);
        for (const row of appRows.rows) {
          const list = appItemsMap.get(row.application_id) || [];
          list.push({
            id: row.id,
            documentTypeCode: row.document_type_code,
            ordinal: row.ordinal,
            mandatory: row.mandatory,
          });
          appItemsMap.set(row.application_id, list);
        }
      }

      const data: UploadLinkRecord[] = dataRows.map((r) => {
        let details = (r.items || []).map((id) => itemsMap.get(id)).filter(Boolean) as {
          id: string;
          documentTypeCode: string;
          ordinal: number;
          mandatory: boolean;
        }[];
        if (details.length === 0 && appItemsMap.has(r.application_id)) {
          details = appItemsMap.get(r.application_id) || [];
        }

        return {
          id: r.id as any,
          tenantId: r.tenant_id,
          applicationId: r.application_id,
          items: r.items,
          itemDetails: details,
          recipientContactId: r.recipient_contact_id ?? '',
          expiresAt: new Date(r.expires_at).toISOString(),
          otpRequired: r.otp_required,
          maxUses: r.max_uses,
          uses: r.uses,
          revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
          lockedAt: r.locked_at ? new Date(r.locked_at).toISOString() : null,
          lockVersion: r.lock_version,
          createdAt: new Date(r.created_at).toISOString(),
          createdBy: r.created_by,
          updatedAt: new Date(r.updated_at).toISOString(),
          updatedBy: r.updated_by,
        };
      });

      return { data, meta: { nextCursor, limit } };
    });
  }
}
