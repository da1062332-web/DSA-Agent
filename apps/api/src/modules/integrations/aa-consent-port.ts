// apps/api/src/modules/integrations/aa-consent-port.ts — owner: Vaibhav (task F-08 Account Aggregator consent; built by Bhushan; guest file in
// the integrations module, Prathamesh's lane). The AaConsentPort: finds the tenant's active BANKING.AA_CONSENT connection, calls its adapter
// through the registry (which refuses simulated providers in production), and maps stored inbound webhooks through the adapter's mapping.
// The customer's mobile number is read here, handed to the provider for routing the request to the customer's AA, and never kept.
import {
  AppError,
  ERROR_HTTP_STATUS,
  type AaConsentPort,
  type AaConsentStatusEvent,
  type BankAnalysisProviderOutcome,
  type ErrorCode,
  type IntegrationEnvironment,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { readSubjectContact } from '../crm/messaging/subject-contact';
import type { IntegrationRegistry } from './integration-registry';
import { toConnection } from './integration-service';
import { BANKING_AA_CONSENT, MOCK_AA_PROVIDER, toAaConsentEvent } from './providers/mock-aa-adapter';

/** The callback mapping of each AA provider: the adapter's own. */
const WEBHOOK_MAPPERS: Record<string, (payload: unknown) => AaConsentStatusEvent | null> = {
  [MOCK_AA_PROVIDER]: toAaConsentEvent,
};

/** The providers of BANKING.AA_CONSENT. An analysis whose vendor is one of these is polled through the AA connection. */
export const AA_PROVIDERS: readonly string[] = Object.keys(WEBHOOK_MAPPERS);

function adapterFailure(error: { code: string; message: string } | undefined): AppError {
  const code: ErrorCode =
    error && error.code in ERROR_HTTP_STATUS ? (error.code as ErrorCode) : 'INTERNAL_ERROR';
  return AppError.of(code, error?.message ?? 'The Account Aggregator provider did not return a result.');
}

/** The tenant's active connection for a capability (optionally of one provider). 422 when there is none. */
export async function activeConnectionFor(
  registry: IntegrationRegistry,
  tx: Tx,
  ctx: RequestContext,
  capability: string,
  provider?: string,
) {
  const environment: IntegrationEnvironment = registry.isProductionRuntime() ? 'PRODUCTION' : 'SANDBOX';
  const providerFilter = provider ? sql`AND upper(provider) = ${provider.toUpperCase()}` : sql``;
  const row = (
    await sql<Record<string, unknown>>`
      SELECT * FROM app.integration_connection
       WHERE tenant_id = ${ctx.principal.tenantId} AND capability = ${capability}
         AND environment = ${environment} AND status = 'ACTIVE' ${providerFilter}
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`.execute(tx)
  ).rows[0];
  if (!row) {
    throw AppError.of('VALIDATION_ERROR', `No active ${capability} provider is configured for your company.`, [
      { field: 'provider', issue: 'NO_ACTIVE_CONNECTION' },
    ]);
  }
  return toConnection(row);
}

export function createAaConsentPort(options: { registry: IntegrationRegistry }): AaConsentPort {
  const { registry } = options;

  return {
    async createConsent(tx, ctx, request) {
      const connection = await activeConnectionFor(registry, tx, ctx, BANKING_AA_CONSENT);
      const contact = await readSubjectContact(tx, 'LOAN_APPLICATION', request.applicationId);
      if (!contact?.mobile) {
        throw AppError.of(
          'VALIDATION_ERROR',
          'The customer has no mobile number for the Account Aggregator request.',
          [{ field: 'customer', issue: 'NO_MOBILE' }],
        );
      }
      const result = await registry.executeOperation<unknown, { vendorRef: string }>(
        connection,
        BANKING_AA_CONSENT,
        {
          action: 'CREATE_CONSENT',
          requestId: request.requestId,
          customerMobile: contact.mobile,
          rangeFrom: request.rangeFrom,
          rangeTo: request.rangeTo,
          expiresAt: request.expiresAt,
        },
        { correlationId: ctx.correlationId },
      );
      if (!result.success || !result.data?.vendorRef) throw adapterFailure(result.error);
      return { provider: connection.provider.toUpperCase(), vendorRef: result.data.vendorRef };
    },

    async fetchForAnalysis(tx, ctx, request) {
      const connection = await activeConnectionFor(registry, tx, ctx, BANKING_AA_CONSENT, request.provider);
      const result = await registry.executeOperation<unknown, BankAnalysisProviderOutcome>(
        connection,
        BANKING_AA_CONSENT,
        { action: 'FETCH', vendorRef: request.vendorRef, analysisId: request.analysisId },
        { correlationId: ctx.correlationId },
      );
      if (!result.success || !result.data?.vendorReference) throw adapterFailure(result.error);
      return result.data;
    },

    async webhookEvent(tx, ctx, inboundWebhookId) {
      const row = (
        await sql<{ provider: string; payload: unknown }>`
          SELECT provider, payload FROM app.inbound_webhook
           WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${inboundWebhookId}`.execute(tx)
      ).rows[0];
      if (!row) return null;
      const provider = row.provider.toUpperCase();
      const map = WEBHOOK_MAPPERS[provider];
      if (!map) return null;
      const payload = typeof row.payload === 'string' ? (JSON.parse(row.payload) as unknown) : row.payload;
      return { provider, event: map(payload) };
    },
  };
}
