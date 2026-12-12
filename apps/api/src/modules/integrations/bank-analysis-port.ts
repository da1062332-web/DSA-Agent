// apps/api/src/modules/integrations/bank-analysis-port.ts — owner: Vaibhav (P4-15, guest file in the integrations module; Prathamesh
// reviews). The BankAnalysisPort: finds the tenant's active BANKING.ANALYSE connection, calls its adapter through the registry (which
// refuses simulated providers in production), and maps stored inbound webhooks through the same adapter mapping a poll uses.
import {
  AppError,
  ERROR_HTTP_STATUS,
  type BankAnalysisPort,
  type BankAnalysisProviderOutcome,
  type ErrorCode,
  type IntegrationEnvironment,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { IntegrationRegistry } from './integration-registry';
import { toConnection } from './integration-service';
import { BANKING_ANALYSE, MOCK_BANKING_PROVIDER, toAnalysisOutcome } from './providers/mock-banking-adapter';
import { AA_PROVIDERS, activeConnectionFor } from './aa-consent-port';
import { BANKING_AA_CONSENT } from './providers/mock-aa-adapter';

/** The result mapping of each bank-analysis provider: the adapter's own, so a webhook and a poll store the same shape. */
const WEBHOOK_MAPPERS: Record<string, (payload: unknown) => BankAnalysisProviderOutcome | null> = {
  [MOCK_BANKING_PROVIDER]: toAnalysisOutcome,
};

function adapterFailure(error: { code: string; message: string } | undefined): AppError {
  const code: ErrorCode =
    error && error.code in ERROR_HTTP_STATUS ? (error.code as ErrorCode) : 'INTERNAL_ERROR';
  return AppError.of(code, error?.message ?? 'The bank-analysis provider did not return a result.');
}

export function createBankAnalysisPort(options: { registry: IntegrationRegistry }): BankAnalysisPort {
  const { registry } = options;

  async function activeConnection(tx: Tx, ctx: RequestContext, provider?: string) {
    const environment: IntegrationEnvironment = registry.isProductionRuntime() ? 'PRODUCTION' : 'SANDBOX';
    const providerFilter = provider ? sql`AND upper(provider) = ${provider.toUpperCase()}` : sql``;
    const row = (
      await sql<Record<string, unknown>>`
        SELECT * FROM app.integration_connection
         WHERE tenant_id = ${ctx.principal.tenantId} AND capability = ${BANKING_ANALYSE}
           AND environment = ${environment} AND status = 'ACTIVE' ${providerFilter}
         ORDER BY updated_at DESC, id DESC
         LIMIT 1`.execute(tx)
    ).rows[0];
    if (!row) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'No active bank-statement analysis provider is configured for your company.',
        [{ field: 'provider', issue: 'NO_ACTIVE_CONNECTION' }],
      );
    }
    return toConnection(row);
  }

  return {
    async submit(tx, ctx, request) {
      const connection = await activeConnection(tx, ctx);
      const result = await registry.executeOperation<unknown, BankAnalysisProviderOutcome>(
        connection,
        BANKING_ANALYSE,
        { action: 'SUBMIT', analysisId: request.analysisId, documentVersionIds: request.documentVersionIds },
        { correlationId: ctx.correlationId },
      );
      if (!result.success || result.data?.status !== 'SUBMITTED') throw adapterFailure(result.error);
      return { provider: connection.provider.toUpperCase(), vendorReference: result.data.vendorReference };
    },

    async poll(tx, ctx, request) {
      // F-08: an analysis of statements fetched through an Account Aggregator is polled at the AA provider, which ran it.
      const viaAa = AA_PROVIDERS.includes(request.provider.toUpperCase());
      const connection = viaAa
        ? await activeConnectionFor(registry, tx, ctx, BANKING_AA_CONSENT, request.provider)
        : await activeConnection(tx, ctx, request.provider);
      const result = await registry.executeOperation<unknown, BankAnalysisProviderOutcome>(
        connection,
        viaAa ? BANKING_AA_CONSENT : BANKING_ANALYSE,
        { action: 'POLL', vendorReference: request.vendorReference },
        { correlationId: ctx.correlationId },
      );
      if (!result.success || !result.data) throw adapterFailure(result.error);
      return result.data;
    },

    async webhookOutcome(tx, ctx, inboundWebhookId) {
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
      return { provider, outcome: map(payload) };
    },
  };
}
