// apps/api/src/modules/integrations/lender-api/connection-store.ts — owner: Prathamesh (P4-11). The reads and writes of lender_api_connection (migration
// 0137), in one place, for the lender API port and the lender API module. Everything runs in the caller's transaction (row-level security), and the
// tenant is filtered here as well as by the policy. A credential is never read here: a row holds a vault reference, nothing more.
import type {
  IntegrationConnection,
  IntegrationEnvironment,
  LenderApiConnectionResource,
  LenderApiSyncOutcome,
  Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';

export interface LenderApiConnectionRow {
  id: string;
  tenant_id: string;
  lender_id: string;
  provider: string;
  environment: IntegrationEnvironment;
  credentials_ref: string;
  config: Record<string, unknown>;
  status_map: Record<string, string>;
  webhook_path_id: string;
  active: boolean;
  last_sync_at: Date | null;
  last_sync_outcome: LenderApiSyncOutcome | null;
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

const object = (v: unknown): Record<string, unknown> =>
  typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : ((v ?? {}) as Record<string, unknown>);

function normalise(r: Record<string, unknown>): LenderApiConnectionRow {
  return {
    ...(r as unknown as LenderApiConnectionRow),
    config: object(r.config),
    status_map: object(r.status_map) as Record<string, string>,
    lock_version: Number(r.lock_version),
  };
}

/** The ACTIVE connection of a lender for the runtime's environment, or null. */
export async function findActiveLenderConnection(
  tx: Tx,
  tenantId: string,
  lenderId: string,
  environment: IntegrationEnvironment,
): Promise<LenderApiConnectionRow | null> {
  const found = await sql<Record<string, unknown>>`
    SELECT * FROM app.lender_api_connection
     WHERE tenant_id = ${tenantId} AND lender_id = ${lenderId} AND environment = ${environment} AND active`.execute(
    tx,
  );
  return found.rows[0] ? normalise(found.rows[0]) : null;
}

/** A lender's connection in one environment, active or not (the configuration screen). */
export async function findLenderConnection(
  tx: Tx,
  tenantId: string,
  lenderId: string,
  environment?: IntegrationEnvironment,
): Promise<LenderApiConnectionRow | null> {
  const found = await sql<Record<string, unknown>>`
    SELECT * FROM app.lender_api_connection
     WHERE tenant_id = ${tenantId} AND lender_id = ${lenderId}
       ${environment ? sql`AND environment = ${environment}` : sql``}
     ORDER BY active DESC, CASE environment WHEN 'PRODUCTION' THEN 0 ELSE 1 END, updated_at DESC
     LIMIT 1`.execute(tx);
  return found.rows[0] ? normalise(found.rows[0]) : null;
}

export async function findLenderConnectionById(
  tx: Tx,
  tenantId: string,
  connectionId: string,
): Promise<LenderApiConnectionRow | null> {
  const found = await sql<Record<string, unknown>>`
    SELECT * FROM app.lender_api_connection WHERE tenant_id = ${tenantId} AND id = ${connectionId}`.execute(
    tx,
  );
  return found.rows[0] ? normalise(found.rows[0]) : null;
}

/** Every active connection of the tenant for the runtime's environment (the polling sweep). */
export async function listActiveLenderConnections(
  tx: Tx,
  tenantId: string,
  environment: IntegrationEnvironment,
): Promise<LenderApiConnectionRow[]> {
  const found = await sql<Record<string, unknown>>`
    SELECT * FROM app.lender_api_connection
     WHERE tenant_id = ${tenantId} AND environment = ${environment} AND active
     ORDER BY id`.execute(tx);
  return found.rows.map(normalise);
}

/** Notes when a connection last did something with its lender, and how it went. Never throws for a connection that is gone. */
export async function recordSync(
  tx: Tx,
  tenantId: string,
  connectionId: string,
  outcome: LenderApiSyncOutcome,
  at: Date,
): Promise<void> {
  await sql`
    UPDATE app.lender_api_connection
       SET last_sync_at = ${at}, last_sync_outcome = ${outcome}
     WHERE tenant_id = ${tenantId} AND id = ${connectionId}`.execute(tx);
}

/** The connection as the integration registry takes it, so a lender call goes through the same production guard as every other vendor call. */
export function toIntegrationConnection(r: LenderApiConnectionRow): IntegrationConnection {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    provider: r.provider,
    capability: 'LENDER.CASE_STATUS',
    environment: r.environment,
    credentialRef: r.credentials_ref,
    config: r.config,
    status: r.active ? 'ACTIVE' : 'INACTIVE',
    health: null,
    lockVersion: r.lock_version,
    createdAt: new Date(r.created_at).toISOString(),
    createdBy: r.created_by,
    updatedAt: new Date(r.updated_at).toISOString(),
    updatedBy: r.updated_by,
  } as IntegrationConnection;
}

/** The credential reference must be this tenant's own (the database enforces it too: a defence in depth against a row written another way). */
export const credentialsAreOwn = (r: LenderApiConnectionRow): boolean =>
  r.credentials_ref.startsWith(`vault://tenants/${r.tenant_id}/${r.environment.toLowerCase()}/`);

export function toResource(r: LenderApiConnectionRow): LenderApiConnectionResource {
  return {
    id: r.id,
    lenderId: r.lender_id,
    provider: r.provider,
    environment: r.environment,
    credentialsRef: r.credentials_ref,
    config: r.config as LenderApiConnectionResource['config'],
    statusMap: r.status_map as LenderApiConnectionResource['statusMap'],
    active: r.active,
    webhookPath: `/public/v1/lender-api/webhooks/${r.webhook_path_id}`,
    lastSyncAt: r.last_sync_at ? new Date(r.last_sync_at).toISOString() : null,
    lastSyncOutcome: r.last_sync_outcome,
    version: r.lock_version,
  };
}
