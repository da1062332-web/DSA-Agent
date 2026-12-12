// apps/api/src/modules/integrations/lender-api-port.ts
// Module 28: Integration Management (MOD-INT) — LenderApiPort implementation (P4-11). The lender API module pushes a submitted case to a lender's
// partner API and asks it for a status through this port. It finds the lender's ACTIVE connection (lender_api_connection) for the runtime's
// environment and calls the adapter through the registry, so the production guard applies to every call: a simulated provider or the development
// vault never serves production. It runs in the caller's transaction.
//
// Nothing a lender sends is trusted as a status until the caller has mapped it: a refusal, a timeout and a lender that does not know the case are
// different outcomes here, and none is ever read as a status. The credential of one tenant is never used for another: a connection whose vault
// reference is not its own tenant's is unusable. Nothing the call carried (the package, the key) is kept in the result.
import {
  AppError,
  type IntegrationConnection,
  type LenderApiPort,
  type LenderApiPushOutcome,
  type LenderApiRefusal,
  type LenderApiStatusOutcome,
} from '@dsa/contracts';
import {
  credentialsAreOwn,
  findActiveLenderConnection,
  findLenderConnection,
  findLenderConnectionById,
  listActiveLenderConnections,
  recordSync,
  toIntegrationConnection,
  type LenderApiConnectionRow,
} from './lender-api/connection-store';
import type { IntegrationRegistry } from './integration-registry';
import { verifyInboundSignature } from './inbound-webhooks';
import type { LenderFailureData, LenderPushData, LenderStatusData } from './providers/lender-rest-adapter';

export const LENDER_API_CAPABILITY = 'LENDER.CASE_STATUS';
const MAX_SKEW_SECONDS = 300;

export interface LenderApiPortOptions {
  registry: IntegrationRegistry;
}

export function createLenderApiPort(options: LenderApiPortOptions): LenderApiPort {
  const { registry } = options;
  const environment = () => (registry.isProductionRuntime() ? ('PRODUCTION' as const) : ('SANDBOX' as const));

  /** The connection to call, or the reason there is none. A usable connection has an adapter, this tenant's own credentials and passes the production guard. */
  async function usable(
    tx: Parameters<LenderApiPort['isConfigured']>[0],
    tenantId: string,
    lenderId: string,
  ): Promise<
    | { ok: true; row: LenderApiConnectionRow; connection: IntegrationConnection }
    | {
        ok: false;
        provider: string | null;
        reason: Extract<LenderApiRefusal, 'NO_ACTIVE_CONNECTION' | 'CONNECTION_UNUSABLE'>;
      }
  > {
    const row = await findActiveLenderConnection(tx, tenantId, lenderId, environment());
    if (!row) return { ok: false, provider: null, reason: 'NO_ACTIVE_CONNECTION' };
    const connection = toIntegrationConnection(row);
    if (!credentialsAreOwn(row) || registry.unusableReason(connection) !== null) {
      return { ok: false, provider: row.provider, reason: 'CONNECTION_UNUSABLE' };
    }
    return { ok: true, row, connection };
  }

  return {
    async listActive(tx, ctx) {
      const rows = await listActiveLenderConnections(tx, ctx.principal.tenantId, environment());
      return rows
        .filter((r) => credentialsAreOwn(r) && registry.unusableReason(toIntegrationConnection(r)) === null)
        .map((r) => ({
          connectionId: r.id,
          lenderId: r.lender_id,
          pollIntervalMinutes:
            typeof r.config.pollIntervalMinutes === 'number' ? r.config.pollIntervalMinutes : 60,
        }));
    },

    async isConfigured(tx, ctx, lenderId) {
      return (await usable(tx, ctx.principal.tenantId, lenderId)).ok;
    },

    async pushCase(tx, ctx, lenderId, request) {
      const found = await usable(tx, ctx.principal.tenantId, lenderId);
      if (!found.ok) return { kind: 'REFUSED', provider: found.provider, reason: found.reason };
      const provider = found.row.provider;
      const noted = async <T extends LenderApiPushOutcome>(outcome: T): Promise<T> => {
        await recordSync(
          tx,
          ctx.principal.tenantId,
          found.row.id,
          outcome.kind === 'ACCEPTED' ? 'PUSHED' : 'FAILED',
          ctx.now,
        );
        return outcome;
      };
      try {
        const result = await registry.executeOperation<unknown, LenderPushData | LenderFailureData>(
          found.connection,
          LENDER_API_CAPABILITY,
          {
            kind: 'PUSH_CASE',
            caseReference: request.caseReference,
            attemptNo: request.attemptNo,
            productCategory: request.productCategory,
            packageSha256: request.packageSha256,
            packageFileName: request.packageFileName,
            packageBase64: Buffer.from(request.packageZip).toString('base64'),
            correlationId: request.correlationId,
          },
          { correlationId: request.correlationId },
        );
        // The call summary would hold the whole package.
        delete (result.metadata as { maskedPayloadSummary?: string }).maskedPayloadSummary;
        if (result.success) {
          const data = result.data as Partial<LenderPushData> | undefined;
          if (typeof data?.reference === 'string') {
            return noted({
              kind: 'ACCEPTED',
              provider,
              reference: data.reference,
              lenderStatus: data.lenderStatus ?? null,
            });
          }
          return noted({ kind: 'UNKNOWN', provider });
        }
        const data = result.data as Partial<LenderFailureData> | undefined;
        if (data?.outcome === 'REFUSED' && data.reason)
          return noted({ kind: 'REFUSED', provider, reason: data.reason });
        return noted({ kind: 'UNKNOWN', provider });
      } catch (err) {
        // The registry refuses (the production guard, an unreadable vault reference) with an AppError: the connection cannot serve this call.
        return noted(
          err instanceof AppError
            ? { kind: 'REFUSED', provider, reason: 'CONNECTION_UNUSABLE' }
            : { kind: 'UNKNOWN', provider },
        );
      }
    },

    async fetchStatus(tx, ctx, lenderId, lenderReference, correlationId) {
      const found = await usable(tx, ctx.principal.tenantId, lenderId);
      if (!found.ok) return { kind: 'UNAVAILABLE', provider: found.provider, reason: found.reason };
      const provider = found.row.provider;
      const failed = async <T extends LenderApiStatusOutcome>(outcome: T): Promise<T> => {
        await recordSync(tx, ctx.principal.tenantId, found.row.id, 'FAILED', ctx.now);
        return outcome;
      };
      try {
        const result = await registry.executeOperation<unknown, LenderStatusData | LenderFailureData>(
          found.connection,
          LENDER_API_CAPABILITY,
          { kind: 'FETCH_STATUS', lenderReference, correlationId },
          { correlationId },
        );
        delete (result.metadata as { maskedPayloadSummary?: string }).maskedPayloadSummary;
        if (result.success) {
          const data = result.data as Partial<LenderStatusData> | undefined;
          if (typeof data?.lenderStatus === 'string') {
            return {
              kind: 'FOUND',
              provider,
              status: {
                lenderStatus: data.lenderStatus,
                reasonText: data.reasonText ?? null,
                query: data.query ?? null,
              },
            };
          }
          return failed({ kind: 'UNKNOWN', provider });
        }
        const data = result.data as Partial<LenderFailureData> | undefined;
        if (data?.outcome === 'NOT_FOUND') return failed({ kind: 'NOT_FOUND', provider });
        if (data?.outcome === 'REFUSED' && data.reason)
          return failed({ kind: 'UNAVAILABLE', provider, reason: data.reason });
        return failed({ kind: 'UNKNOWN', provider });
      } catch (err) {
        return failed(
          err instanceof AppError
            ? { kind: 'UNAVAILABLE', provider, reason: 'CONNECTION_UNUSABLE' }
            : { kind: 'UNKNOWN', provider },
        );
      }
    },

    async verifyWebhook(tx, ctx, connectionId, check) {
      try {
        const row = await findLenderConnectionById(tx, ctx.principal.tenantId, connectionId);
        if (!row || !row.active || !credentialsAreOwn(row)) return false;
        const skew = Math.abs(Date.now() / 1000 - Number(check.timestamp));
        if (!/^\d{9,11}$/.test(check.timestamp) || skew > MAX_SKEW_SECONDS) return false;
        const credentials = await registry.resolveCredentialsFor(toIntegrationConnection(row));
        if (!credentials.apiSecret) return false;
        return verifyInboundSignature(
          credentials.apiSecret,
          check.timestamp,
          Buffer.from(check.rawBody),
          check.signature,
        );
      } catch {
        // Any failure to check is "not verified"; the caller answers the same 401 whatever went wrong.
        return false;
      }
    },

    async test(tx, ctx, lenderId) {
      // The test button works on a connection that is not switched on yet: that is when it is needed.
      const row = await findLenderConnection(tx, ctx.principal.tenantId, lenderId, environment());
      if (!row) {
        return {
          healthy: false,
          latencyMs: 0,
          message: 'The lender has no API connection for this environment.',
        };
      }
      const connection = toIntegrationConnection(row);
      if (!credentialsAreOwn(row) || registry.unusableReason(connection) !== null) {
        return {
          healthy: false,
          latencyMs: 0,
          message:
            'The banking partner API connection cannot be used here (its provider or its credentials are refused).',
        };
      }
      const health = await registry.checkHealth(connection);
      await recordSync(
        tx,
        ctx.principal.tenantId,
        row.id,
        health.healthy ? 'TEST_OK' : 'TEST_FAILED',
        ctx.now,
      );
      return {
        healthy: health.healthy,
        latencyMs: Math.max(0, Math.round(health.latencyMs)),
        message:
          health.message ?? (health.healthy ? 'The banking partner API answers.' : 'The banking partner API did not answer.'),
      };
    },
  };
}
