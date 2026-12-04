// apps/api/src/modules/integrations/telephony-port.ts — owner: Bhushan (P4-14, guest work in MOD-INT; folder owner Prathamesh told).
// TelephonyProviderPort: the dialler in crm/activities reaches the tenant's TELEPHONY.CALL provider only through here. Calls go through the
// registry, so the production guard (no simulated provider, no development vault) applies to every bridge and every recording; the callback
// secret is read through registry.resolveCredentialsFor, which applies the same guard. Every outcome is classified, none is guessed, and no
// outcome or error carries a number. The registry's masked copy of the request is dropped: the keys agentNumber and customerNumber are not
// ones its masker knows.
import {
  TELEPHONY_CAPABILITY,
  type BridgeCallOutcome,
  type IntegrationConnection,
  type IntegrationEnvironment,
  type TelephonyProviderPort,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { IntegrationRegistry } from './integration-registry';
import { toConnection } from './integration-service';
import {
  callbackSecretOf,
  isTelephonyAdapter,
  type TelephonyAdapterInput,
  type TelephonyAdapterOutput,
} from './providers/telephony-adapters';

export interface TelephonyPortOptions {
  registry: IntegrationRegistry;
}

/** The path a provider calls back on, under /public/v1. */
export const telephonyCallbackPath = (connectionId: string) =>
  `/public/v1/telephony/callbacks/${encodeURIComponent(connectionId)}`;

export function createTelephonyProviderPort(options: TelephonyPortOptions): TelephonyProviderPort {
  const { registry } = options;

  // Production runs production connections only; every other environment uses the sandbox ones. The most recently changed active one wins.
  const activeConnection = async (tx: Tx, tenantId: string): Promise<IntegrationConnection | null> => {
    const environment: IntegrationEnvironment = registry.isProductionRuntime() ? 'PRODUCTION' : 'SANDBOX';
    const found = await sql<Record<string, unknown>>`
      SELECT * FROM app.integration_connection
       WHERE tenant_id = ${tenantId} AND capability = ${TELEPHONY_CAPABILITY}
         AND environment = ${environment} AND status = 'ACTIVE'
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`.execute(tx);
    return found.rows[0] ? toConnection(found.rows[0]) : null;
  };

  const connectionById = async (
    tx: Tx,
    tenantId: string,
    id: string,
  ): Promise<IntegrationConnection | null> => {
    const found = await sql<Record<string, unknown>>`
      SELECT * FROM app.integration_connection
       WHERE tenant_id = ${tenantId} AND id = ${id} AND capability = ${TELEPHONY_CAPABILITY}`.execute(tx);
    return found.rows[0] ? toConnection(found.rows[0]) : null;
  };

  return {
    async bridge(tx, tenantId, request): Promise<BridgeCallOutcome> {
      const connection = await activeConnection(tx, tenantId);
      if (!connection) return { kind: 'NOT_CONFIGURED' };
      const adapter = registry.getAdapter(connection.provider);
      const unusable = {
        kind: 'ERROR',
        provider: connection.provider,
        reason: 'CONNECTION_UNUSABLE',
        retryable: false,
      } as const;
      if (!isTelephonyAdapter(adapter)) return unusable;

      let statusCallbackUrl = '';
      try {
        const query = adapter.callbackQuery(
          callbackSecretOf(await registry.resolveCredentialsFor(connection)) ?? '',
          connection.id,
          request.callId,
        );
        if (Object.keys(query).length > 0) {
          const base =
            typeof connection.config.callbackBaseUrl === 'string' ? connection.config.callbackBaseUrl : '';
          if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(base) || !query.sig) return unusable;
          statusCallbackUrl = `${base}${telephonyCallbackPath(connection.id)}?${new URLSearchParams(query).toString()}`;
        }
      } catch {
        // A simulated provider or the development vault in production, or a vault that cannot be read.
        return unusable;
      }

      const input: TelephonyAdapterInput = {
        action: 'BRIDGE',
        callId: request.callId,
        agentNumber: request.agentNumber,
        customerNumber: request.customerNumber,
        record: request.record,
        statusCallbackUrl,
      };
      let result;
      try {
        result = await registry.executeOperation<TelephonyAdapterInput, TelephonyAdapterOutput>(
          connection,
          TELEPHONY_CAPABILITY,
          input,
          {
            correlationId: request.correlationId,
          },
        );
      } catch {
        return unusable;
      }
      delete (result.metadata as { maskedPayloadSummary?: string }).maskedPayloadSummary;
      if (result.success && result.data && 'providerCallId' in result.data) {
        return {
          kind: 'PLACED',
          provider: connection.provider,
          connectionId: connection.id,
          providerCallId: result.data.providerCallId,
        };
      }
      const retryable = result.error?.retryable === true;
      return {
        kind: 'ERROR',
        provider: connection.provider,
        reason: retryable ? 'UNAVAILABLE' : 'REJECTED_BY_PROVIDER',
        retryable,
      };
    },

    async resolveCallbackConnection(tx, connectionId) {
      if (!/^[A-Za-z0-9_-]{3,80}$/.test(connectionId)) return null;
      const r = await sql<{ tenant_id: string; connection_id: string; provider: string }>`
        SELECT * FROM app.resolve_telephony_entry(${connectionId})`.execute(tx);
      const row = r.rows[0];
      return row
        ? { tenantId: row.tenant_id, connectionId: row.connection_id, provider: row.provider }
        : null;
    },

    async verifyCallback(tx, ref, input) {
      const connection = await connectionById(tx, ref.tenantId, ref.connectionId);
      if (!connection || connection.status !== 'ACTIVE') return null;
      const adapter = registry.getAdapter(connection.provider);
      if (!isTelephonyAdapter(adapter)) return null;
      let secret: string | null;
      try {
        // Refuses a simulated provider or the development vault in production, as a call would.
        secret = callbackSecretOf(await registry.resolveCredentialsFor(connection));
      } catch {
        return null;
      }
      if (!secret) return null;
      let event;
      try {
        event = adapter.parseCallback(secret, connection.id, input);
      } catch {
        return null;
      }
      if (!event) return null;
      const branchId = connection.config.missedCallBranchId;
      const category = connection.config.missedCallProductCategory;
      return {
        event,
        lead:
          typeof branchId === 'string' && /^[A-Za-z0-9_-]{3,80}$/.test(branchId)
            ? {
                branchId,
                productCategory:
                  typeof category === 'string' && /^[A-Z]{2,10}$/.test(category) ? category : 'PL',
              }
            : null,
      };
    },

    async fetchRecording(tx, tenantId, connectionId, recordingRef, correlationId) {
      const connection = await connectionById(tx, tenantId, connectionId);
      if (!connection) return null;
      try {
        const result = await registry.executeOperation<TelephonyAdapterInput, TelephonyAdapterOutput>(
          connection,
          TELEPHONY_CAPABILITY,
          { action: 'RECORDING', recordingRef },
          { correlationId },
        );
        if (result.success && result.data && 'contentBase64' in result.data) {
          return {
            contentType: result.data.contentType,
            body: Buffer.from(result.data.contentBase64, 'base64'),
          };
        }
        return null;
      } catch {
        return null;
      }
    },
  };
}
