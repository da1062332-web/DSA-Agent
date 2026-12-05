// apps/api/src/modules/origination/connectors/tax-profile.ts — lane owner: Bhushan; written for F-01 (tax on partner payouts).
//   GET /v1/connectors/{id}/tax-profile   connector.read (and the connector visible to the reader). With no row saved the
//                                         defaults are returned with lockVersion 0.
//   PUT /v1/connectors/{id}/tax-profile   connector.manage; If-Match (0 for the first save). GST registered, whether the PAN
//                                         is operative, and a lower-deduction certificate with its rate and dates. Audited
//                                         with before and after in the same transaction.
// A profile changes the tax on the next payout only: lines already in a payout keep the tax they were given.
import {
  AppError,
  dateToDateOnly,
  type ConnectorTaxProfile,
  type PutConnectorTaxProfileInput,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { ulid } from 'ulid';
import type { ApiDeps } from '../../types';
import { assertVisible } from './connector-service';

interface Row {
  connector_id: string;
  gst_registered: boolean;
  pan_operative: boolean;
  ldc_rate_bps: number | null;
  ldc_valid_from: Date | string | null;
  ldc_valid_to: Date | string | null;
  lock_version: number;
  updated_at: Date;
}

const day = (v: Date | string | null): string | null =>
  v === null ? null : v instanceof Date ? dateToDateOnly(v) : String(v).slice(0, 10);

function toResource(connectorId: string, r: Row | undefined): ConnectorTaxProfile {
  if (!r) {
    return {
      connectorId,
      gstRegistered: false,
      panOperative: true,
      ldcRateBps: null,
      ldcValidFrom: null,
      ldcValidTo: null,
      lockVersion: 0,
      updatedAt: null,
    };
  }
  return {
    connectorId,
    gstRegistered: r.gst_registered,
    panOperative: r.pan_operative,
    ldcRateBps: r.ldc_rate_bps === null ? null : Number(r.ldc_rate_bps),
    ldcValidFrom: day(r.ldc_valid_from),
    ldcValidTo: day(r.ldc_valid_to),
    lockVersion: r.lock_version,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

async function readRow(
  tx: Tx,
  ctx: RequestContext,
  connectorId: string,
  lock = false,
): Promise<Row | undefined> {
  const res = await sql<Row>`
    SELECT connector_id, gst_registered, pan_operative, ldc_rate_bps, ldc_valid_from, ldc_valid_to, lock_version, updated_at
      FROM app.connector_tax_profile
     WHERE tenant_id = ${ctx.principal.tenantId} AND connector_id = ${connectorId}
     ${lock ? sql`FOR UPDATE` : sql``}`.execute(tx);
  return res.rows[0];
}

export async function getConnectorTaxProfile(
  deps: Pick<ApiDeps, 'authz' | 'txRunner'>,
  ctx: RequestContext,
  connectorId: string,
): Promise<ConnectorTaxProfile> {
  deps.authz.requirePermission(ctx, 'connector.read');
  return deps.txRunner.withTenantTx(ctx, async (tx) => {
    await assertVisible(tx, ctx, connectorId);
    return toResource(connectorId, await readRow(tx, ctx, connectorId));
  });
}

export async function putConnectorTaxProfile(
  deps: Pick<ApiDeps, 'authz' | 'txRunner' | 'audit'>,
  ctx: RequestContext,
  connectorId: string,
  input: PutConnectorTaxProfileInput,
  ifMatch: number,
): Promise<ConnectorTaxProfile> {
  deps.authz.requirePermission(ctx, 'connector.manage');
  return deps.txRunner.withTenantTx(ctx, async (tx) => {
    await assertVisible(tx, ctx, connectorId);
    const current = await readRow(tx, ctx, connectorId, true);
    const before = toResource(connectorId, current);
    if (before.lockVersion !== ifMatch) {
      throw AppError.of(
        'VERSION_CONFLICT',
        `The tax profile has version ${before.lockVersion}, but the request gave ${ifMatch}. Reload and try again.`,
        [{ field: 'If-Match', issue: 'VERSION_MISMATCH' }],
      );
    }
    let written: Row | undefined;
    // A saved profile starts at version 1, so the 0 that stands for "no profile yet" can never match it again.
    if (!current) {
      const res = await sql<Row>`
        INSERT INTO app.connector_tax_profile (id, tenant_id, connector_id, gst_registered, pan_operative, ldc_rate_bps,
          ldc_valid_from, ldc_valid_to, lock_version, created_by, updated_by)
        VALUES (${`ctp_${ulid()}`}, ${ctx.principal.tenantId}, ${connectorId}, ${input.gstRegistered}, ${input.panOperative},
          ${input.ldcRateBps}, ${input.ldcValidFrom}::date, ${input.ldcValidTo}::date, 1, ${ctx.principal.id}, ${ctx.principal.id})
        RETURNING connector_id, gst_registered, pan_operative, ldc_rate_bps, ldc_valid_from, ldc_valid_to, lock_version,
          updated_at`.execute(tx);
      written = res.rows[0];
    } else {
      const res = await sql<Row>`
        UPDATE app.connector_tax_profile
           SET gst_registered = ${input.gstRegistered}, pan_operative = ${input.panOperative},
               ldc_rate_bps = ${input.ldcRateBps}, ldc_valid_from = ${input.ldcValidFrom}::date,
               ldc_valid_to = ${input.ldcValidTo}::date, updated_by = ${ctx.principal.id}
         WHERE tenant_id = ${ctx.principal.tenantId} AND connector_id = ${connectorId} AND lock_version = ${ifMatch}
        RETURNING connector_id, gst_registered, pan_operative, ldc_rate_bps, ldc_valid_from, ldc_valid_to, lock_version,
          updated_at`.execute(tx);
      written = res.rows[0];
    }
    if (!written) {
      throw AppError.of('VERSION_CONFLICT', 'The tax profile changed while saving. Reload and try again.', [
        { field: 'If-Match', issue: 'VERSION_MISMATCH' },
      ]);
    }
    const after = toResource(connectorId, written);
    await deps.audit.record(tx, ctx, {
      action: 'connector.tax_profile_changed',
      entityType: 'connector',
      entityId: connectorId,
      before: { ...before, updatedAt: undefined },
      after: { ...after, updatedAt: undefined },
      permissionUsed: 'connector.manage',
    });
    return after;
  });
}
