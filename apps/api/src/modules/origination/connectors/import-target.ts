// apps/api/src/modules/origination/connectors/import-target.ts — lane owner: Bhushan; written for F-02 (import of a DSA's existing
// data). The CONNECTOR target: one partner per row, created by ConnectorService.insertConnector, the same insert, duplicate checks
// and audit as API-CON-001, in the import's transaction. The partner starts in DRAFT, as one added by hand does, and nothing is sent.
// The PAN is the one sensitive field this target takes: it goes through the connector's own path (encrypted, blind-indexed, masked)
// and is never stored, logged or returned in clear; every other column refuses PAN, Aadhaar and account patterns.
import {
  CreateConnectorSchema,
  freeTextNoS3,
  type CreateConnectorInput,
  type MigrationImportHandler,
  type MigrationRowCheck,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import { blindIndexCandidates, ConnectorService } from './connector-service';

interface ConnectorImportState {
  /** Hex blind indexes of every PAN and mobile already held by a partner of the tenant, plus those of rows checked earlier in this run. */
  panHashes: Set<string>;
  mobileHashes: Set<string>;
}

/** 10 digits become +91…; 91 and 10 digits become +91…; anything else is kept for the E.164 check to judge. */
export function normaliseMobile(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return raw.trim();
}

const hex = (b: Buffer) => b.toString('hex');
const ROW_SCHEMA = CreateConnectorSchema.omit({
  primaryBranchId: true,
  relationshipOwnerUserId: true,
  splitShareRate: true,
});

export function createConnectorImportHandler(
  deps: Pick<ApiDeps, 'audit'>,
): MigrationImportHandler<CreateConnectorInput, ConnectorImportState> {
  const service = new ConnectorService(deps as ApiDeps);
  return {
    target: 'CONNECTOR',

    sourceKey: (row) => (row['partnerCode'] ?? '').trim() || null,

    async prepare(tx) {
      const res = await sql<{ pan_hash: Buffer | null; mobile_hash: Buffer | null }>`
        SELECT pan_hash, mobile_hash FROM app.connector`.execute(tx);
      return {
        panHashes: new Set(res.rows.flatMap((r) => (r.pan_hash ? [hex(r.pan_hash)] : []))),
        mobileHashes: new Set(res.rows.flatMap((r) => (r.mobile_hash ? [hex(r.mobile_hash)] : []))),
      };
    },

    async check(_tx, ctx, row, _env, state): Promise<MigrationRowCheck<CreateConnectorInput>> {
      const partnerCode = (row['partnerCode'] ?? '').trim();
      if (!partnerCode || partnerCode.length > 100) {
        return {
          ok: false,
          error: {
            field: 'partnerCode',
            issue: 'REQUIRED',
            message: 'Each partner needs a partnerCode of up to 100 characters.',
          },
        };
      }
      for (const field of ['partnerCode', 'legalName', 'contactPerson', 'gstin', 'email']) {
        const value = row[field] ?? '';
        if (value && freeTextNoS3(value)) {
          return {
            ok: false,
            error: {
              field,
              issue: 'SENSITIVE_DATA',
              message: `${field} holds what looks like a PAN, Aadhaar or account number.`,
            },
          };
        }
      }
      if (!ctx.principal.primaryBranchId) {
        return {
          ok: false,
          error: {
            issue: 'NO_BRANCH',
            message: 'The person importing has no primary branch to place the partners in.',
          },
        };
      }
      // Branch and relationship owner come from the person importing, not the file, so only the row's own fields are validated.
      const parsed = ROW_SCHEMA.safeParse({
        connectorType: (row['connectorType'] ?? '').trim().toUpperCase(),
        legalName: (row['legalName'] ?? '').trim(),
        contactPerson: (row['contactPerson'] ?? '').trim(),
        mobileE164: normaliseMobile(row['mobile'] ?? ''),
        email: (row['email'] ?? '').trim().toLowerCase(),
        pan: (row['pan'] ?? '').trim().toUpperCase(),
        gstin: (row['gstin'] ?? '').trim().toUpperCase() || null,
      });
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        const field = String(issue.path[0] ?? '');
        return {
          ok: false,
          // The message never quotes the value: for the PAN that would put it in the preview.
          error: {
            field: field === 'mobileE164' ? 'mobile' : field,
            issue: 'INVALID',
            message: issue.message,
          },
        };
      }
      const input: CreateConnectorInput = {
        ...parsed.data,
        primaryBranchId: ctx.principal.primaryBranchId,
        relationshipOwnerUserId: ctx.principal.id,
      };
      const pans = blindIndexCandidates(ctx.principal.tenantId, input.pan).map(hex);
      if (pans.some((h) => state.panHashes.has(h))) {
        return {
          ok: false,
          error: { field: 'pan', issue: 'DUPLICATE_PAN', message: 'A partner with this PAN already exists.' },
        };
      }
      const mobiles = blindIndexCandidates(ctx.principal.tenantId, input.mobileE164).map(hex);
      if (mobiles.some((h) => state.mobileHashes.has(h))) {
        return {
          ok: false,
          error: {
            field: 'mobile',
            issue: 'DUPLICATE_MOBILE',
            message: 'A partner with this mobile number already exists.',
          },
        };
      }
      // A later row of the same file with the same PAN or mobile is a duplicate too.
      pans.forEach((h) => state.panHashes.add(h));
      mobiles.forEach((h) => state.mobileHashes.add(h));
      return { ok: true, plan: input };
    },

    async create(tx, ctx, _batchId, plan) {
      const created = await service.insertConnector(tx, ctx, plan);
      return { recordId: created.id, lockVersion: created.lockVersion };
    },
  };
}
