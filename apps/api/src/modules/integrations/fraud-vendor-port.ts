// apps/api/src/modules/integrations/fraud-vendor-port.ts — owner: Prathamesh (P4-16). FraudVendorPort: the fraud check asks a connected fraud vendor for
// its view of an application. It runs in the caller's transaction, finds the tenant's active FRAUD.CHECK connection and calls the adapter through the
// registry, so the production guard (no simulated provider, no development vault) applies to every call.
//
// Every outcome is classified and none is guessed: a tenant without a connection is NOT_CONFIGURED (the internal checks stand alone), an answer is a band
// and a count of signals, and everything else (a timeout, a busy vendor, a refused credential, an unusable connection, a production guard, an answer
// that names no band) is an ERROR. An ERROR is never read as LOW: the check that asked records it, and it is never a pass. The applicant's details leave
// in the request only; the registry's masked summary of them is dropped, and nothing of them is part of an outcome.
import {
  FRAUD_CAPABILITY,
  type FraudVendorError,
  type FraudVendorOutcome,
  type FraudVendorPort,
  type IntegrationEnvironment,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { IntegrationRegistry } from './integration-registry';
import { toConnection } from './integration-service';
import type { FraudCheckData, FraudCheckInput, FraudFailureData } from './providers/fraud-rest-adapter';

export interface FraudVendorPortOptions {
  registry: IntegrationRegistry;
}

const REASONS: readonly FraudVendorError[] = [
  'CONNECTION_UNUSABLE',
  'AUTHORISATION_REJECTED',
  'RATE_LIMITED',
  'UNAVAILABLE',
  'REJECTED_BY_VENDOR',
];

export function createFraudVendorPort(options: FraudVendorPortOptions): FraudVendorPort {
  const { registry } = options;
  // Production runs production connections only; every other environment uses the sandbox ones. The person who runs a check is not an integration
  // admin, so this reads the connection itself and needs no integration.read. The tenant is filtered here as well as by row-level security. If several
  // providers are active, the most recently changed one is used.
  const activeConnection = async (tx: Parameters<FraudVendorPort['check']>[0], tenantId: string) => {
    const environment: IntegrationEnvironment = registry.isProductionRuntime() ? 'PRODUCTION' : 'SANDBOX';
    const found = await sql<Record<string, unknown>>`
      SELECT * FROM app.integration_connection
       WHERE tenant_id = ${tenantId} AND capability = ${FRAUD_CAPABILITY}
         AND environment = ${environment} AND status = 'ACTIVE'
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`.execute(tx);
    return found.rows[0] ? toConnection(found.rows[0]) : null;
  };
  return {
    async isConfigured(tx, ctx) {
      return (await activeConnection(tx, ctx.principal.tenantId as string)) !== null;
    },

    async check(tx, ctx, request): Promise<FraudVendorOutcome> {
      const connection = await activeConnection(tx, ctx.principal.tenantId as string);
      if (!connection) return { kind: 'NOT_CONFIGURED' };

      const input: FraudCheckInput = {
        applicationRef: request.applicationRef,
        customerName: request.customerName,
        mobile: request.mobile,
        email: request.email,
        pincode: request.pincode,
        productCategory: request.productCategory,
        requestedAmount: request.requestedAmount,
        correlationId: request.correlationId,
      };
      let result;
      try {
        result = await registry.executeOperation<FraudCheckInput, FraudCheckData | FraudFailureData>(
          connection,
          FRAUD_CAPABILITY,
          input,
          { correlationId: request.correlationId },
        );
      } catch {
        // The registry refuses a connection it must not use (a simulated provider or the development vault in production, an unknown provider, a
        // vault that cannot be read). That is a connection that cannot answer: an ERROR, never a pass, and not worth repeating until someone fixes it.
        return {
          kind: 'ERROR',
          provider: connection.provider,
          reason: 'CONNECTION_UNUSABLE',
          retryable: false,
        };
      }
      // The registry keeps a masked copy of the request for its call log (a name, an e-mail address and a mobile number are masked by key). This port
      // needs none of it, and a key the masker does not know would not be masked, so it goes.
      delete (result.metadata as { maskedPayloadSummary?: string }).maskedPayloadSummary;

      if (result.success && result.data && 'band' in result.data) {
        return {
          kind: 'ANSWERED',
          provider: connection.provider,
          band: result.data.band,
          signalCount: result.data.signalCount,
          reference: result.data.reference,
        };
      }
      const data = (result.data ?? null) as FraudFailureData | null;
      const reason = data && REASONS.includes(data.reason) ? data.reason : 'UNAVAILABLE';
      return {
        kind: 'ERROR',
        provider: connection.provider,
        reason,
        // The adapter says whether trying again can help; when it said nothing, a transient code is retryable and nothing else is.
        retryable: data ? data.retryable === true : result.error?.retryable === true,
      };
    },
  };
}
