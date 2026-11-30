// apps/api/src/modules/integrations/whatsapp-port.ts
// Module 28: Integration Management (MOD-INT) — WhatsAppProviderPort implementation (P3-03). The messaging module sends a WhatsApp template and
// asks for a template's approval through this port. It finds the tenant's active WHATSAPP connection and calls the adapter through the
// registry, so the production guard (no simulated provider, no development vault) applies to every call. It runs in the caller's transaction.
import {
  AppError,
  ERROR_HTTP_STATUS,
  type AdapterResult,
  type ErrorCode,
  type IntegrationConnection,
  type IntegrationEnvironment,
  type WhatsAppNotSentReason,
  type WhatsAppProviderPort,
  type WhatsAppSendOutcome,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { IntegrationRegistry } from './integration-registry';
import { toConnection } from './integration-service';
import {
  parseTwilioCallback,
  verifyTwilioSignature,
  type WhatsAppAdapterInput,
  type WhatsAppFailureData,
  type WhatsAppSendOutput,
  type WhatsAppStatusOutput,
} from './providers/twilio-whatsapp';

export const WHATSAPP_CAPABILITY = 'MESSAGING.WHATSAPP';

export interface WhatsAppProviderPortOptions {
  registry: IntegrationRegistry;
}

/** An adapter that could not decide becomes the AppError with the adapter's own code, which is always one of the Contracts §6 codes. */
function adapterFailure(error: { code: string; message: string } | undefined): AppError {
  const code: ErrorCode =
    error && error.code in ERROR_HTTP_STATUS ? (error.code as ErrorCode) : 'INTERNAL_ERROR';
  return AppError.of(code, error?.message ?? 'The WhatsApp provider did not return a result.');
}

/**
 * The tenant's active WhatsApp connection for this runtime: a production runtime uses PRODUCTION connections only, every other runtime the
 * sandbox ones. The tenant is filtered here as well as by row-level security. When several are active, the most recently changed one is used.
 */
async function findConnection(
  registry: IntegrationRegistry,
  tx: Parameters<WhatsAppProviderPort['isConfigured']>[0],
  tenantId: string,
): Promise<IntegrationConnection | null> {
  const environment: IntegrationEnvironment = registry.isProductionRuntime() ? 'PRODUCTION' : 'SANDBOX';
  const found = await sql<Record<string, unknown>>`
    SELECT * FROM app.integration_connection
     WHERE tenant_id = ${tenantId} AND capability = ${WHATSAPP_CAPABILITY}
       AND environment = ${environment} AND status = 'ACTIVE'
     ORDER BY updated_at DESC, id DESC
     LIMIT 1`.execute(tx);
  return found.rows[0] ? toConnection(found.rows[0]) : null;
}

/** Whether a failed send was surely not sent, and why. Anything this does not recognise is treated as unknown (the safe side). */
function notSentReason(result: AdapterResult<WhatsAppFailureData>): WhatsAppNotSentReason | null {
  const data = result.data;
  if (!data || data.delivery !== 'NOT_SENT') return null;
  if (data.called === false) return 'CONNECTION_UNUSABLE';
  return result.error?.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'PROVIDER_REFUSED';
}

export function createWhatsAppProviderPort(options: WhatsAppProviderPortOptions): WhatsAppProviderPort {
  const { registry } = options;
  return {
    async isConfigured(tx, ctx) {
      const connection = await findConnection(registry, tx, ctx.principal.tenantId);
      return connection !== null && registry.unusableReason(connection) === null;
    },

    async sendTemplate(tx, ctx, request): Promise<WhatsAppSendOutcome> {
      const connection = await findConnection(registry, tx, ctx.principal.tenantId);
      if (!connection) return { kind: 'NOT_SENT', provider: null, reason: 'NO_ACTIVE_CONNECTION' };
      const provider = connection.provider;
      if (registry.unusableReason(connection) !== null) {
        return { kind: 'NOT_SENT', provider, reason: 'CONNECTION_UNUSABLE' };
      }

      const input: WhatsAppAdapterInput = {
        kind: 'SEND_TEMPLATE',
        mobile: request.mobile,
        providerTemplateId: request.providerTemplateId,
        language: request.language,
        variables: request.variables,
        correlationId: request.correlationId,
      };
      let result: AdapterResult<WhatsAppSendOutput | WhatsAppFailureData>;
      try {
        // The vendor call: the customer's number leaves here, and only here. The registry masks the input in its call log.
        result = await registry.executeOperation<
          WhatsAppAdapterInput,
          WhatsAppSendOutput | WhatsAppFailureData
        >(connection, WHATSAPP_CAPABILITY, input, { correlationId: request.correlationId });
      } catch (err) {
        // The registry refuses (inactive, unknown provider, production guard, vault) before any call is made: surely not sent. Anything
        // else that throws may have thrown after the call, so it is unknown.
        return err instanceof AppError
          ? { kind: 'NOT_SENT', provider, reason: 'CONNECTION_UNUSABLE' }
          : { kind: 'UNKNOWN', provider };
      }

      if (result.success) {
        const data = result.data as Partial<WhatsAppSendOutput> | undefined;
        if (
          data &&
          typeof data.providerMessageId === 'string' &&
          data.providerMessageId !== '' &&
          (data.status === 'QUEUED' || data.status === 'SENT')
        ) {
          return {
            kind: 'ACCEPTED',
            provider,
            providerMessageId: data.providerMessageId,
            status: data.status,
          };
        }
        return { kind: 'UNKNOWN', provider };
      }
      const reason = notSentReason(result as AdapterResult<WhatsAppFailureData>);
      return reason ? { kind: 'NOT_SENT', provider, reason } : { kind: 'UNKNOWN', provider };
    },

    async readCallback(tx, ctx, request) {
      const invalid = { valid: false } as const;
      // The connection must be this tenant's, WhatsApp, and ACTIVE (the public entry already says so; this does not trust it alone).
      const found = await sql<Record<string, unknown>>`
        SELECT * FROM app.integration_connection
         WHERE id = ${request.connectionId} AND tenant_id = ${ctx.principal.tenantId}
           AND capability = ${WHATSAPP_CAPABILITY} AND status = 'ACTIVE'`.execute(tx);
      if (!found.rows[0]) return invalid;
      const connection = toConnection(found.rows[0]);
      // Only Twilio callbacks are understood today; another provider has to bring its own signature and payload rules.
      if (connection.provider.toUpperCase() !== 'TWILIO') return invalid;

      let credentials;
      try {
        credentials = await registry.resolveCredentialsFor(connection);
      } catch {
        return invalid;
      }
      // The URL Twilio signed is the one the connection is configured with, so the check never depends on how a proxy rewrote ours.
      const url =
        typeof connection.config.statusCallbackUrl === 'string' ? connection.config.statusCallbackUrl : '';
      if (!credentials.authToken || url === '') return invalid;
      if (!verifyTwilioSignature(credentials.authToken, url, request.params, request.signature))
        return invalid;
      return { valid: true, provider: connection.provider, callback: parseTwilioCallback(request.params) };
    },

    async templateStatus(tx, ctx, request) {
      const connection = await findConnection(registry, tx, ctx.principal.tenantId);
      if (!connection) {
        throw AppError.of('VALIDATION_ERROR', 'No active WhatsApp provider is configured for this tenant.', [
          { field: 'connection', issue: 'NO_ACTIVE_CONNECTION' },
        ]);
      }
      const unusable = registry.unusableReason(connection);
      if (unusable !== null) {
        throw AppError.of('VALIDATION_ERROR', unusable, [
          { field: 'connection', issue: 'CONNECTION_UNUSABLE' },
        ]);
      }
      const input: WhatsAppAdapterInput = {
        kind: 'TEMPLATE_STATUS',
        providerTemplateId: request.providerTemplateId,
      };
      const result = await registry.executeOperation<WhatsAppAdapterInput, WhatsAppStatusOutput>(
        connection,
        WHATSAPP_CAPABILITY,
        input,
        { correlationId: `tpl_${request.providerTemplateId}` },
      );
      if (!result.success || !result.data) throw adapterFailure(result.error);
      return { provider: connection.provider, status: result.data.status, reason: result.data.reason };
    },
  };
}
