// apps/api/src/modules/integrations/connection-lookup.ts
// Module 28: Integration Management (MOD-INT) — what the WhatsApp port (P3-03) and the SMS and email port (P4-08) share: finding the tenant's
// active connection for a capability, and reading what a failed adapter answer means for "was it sent?".
import type {
  AdapterResult,
  IntegrationConnection,
  IntegrationEnvironment,
  RequestContext,
  Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { IntegrationRegistry } from './integration-registry';
import { toConnection } from './integration-service';
import type { WhatsAppFailureData } from './providers/twilio-whatsapp';

/**
 * The tenant's active connection for a capability, for this runtime: a production runtime uses PRODUCTION connections only, every other
 * runtime the sandbox ones. The tenant is filtered here as well as by row-level security. When several are active, the most recently changed
 * one is used.
 */
export async function findActiveConnection(
  registry: IntegrationRegistry,
  tx: Tx,
  tenantId: string,
  capability: string,
): Promise<IntegrationConnection | null> {
  const environment: IntegrationEnvironment = registry.isProductionRuntime() ? 'PRODUCTION' : 'SANDBOX';
  const found = await sql<Record<string, unknown>>`
    SELECT * FROM app.integration_connection
     WHERE tenant_id = ${tenantId} AND capability = ${capability}
       AND environment = ${environment} AND status = 'ACTIVE'
     ORDER BY updated_at DESC, id DESC
     LIMIT 1`.execute(tx);
  return found.rows[0] ? toConnection(found.rows[0]) : null;
}

export type NotSentReason = 'CONNECTION_UNUSABLE' | 'RATE_LIMITED' | 'PROVIDER_REFUSED';

/** Whether a failed send was surely not sent, and why. Anything this does not recognise is null: treated as unknown (the safe side). */
export function notSentReason(result: AdapterResult<WhatsAppFailureData>): NotSentReason | null {
  const data = result.data;
  if (!data || data.delivery !== 'NOT_SENT') return null;
  if (data.called === false) return 'CONNECTION_UNUSABLE';
  return result.error?.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'PROVIDER_REFUSED';
}

export type { RequestContext };
