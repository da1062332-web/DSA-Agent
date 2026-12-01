// apps/api/src/modules/integrations/digilocker-port.ts
// Module 28: Integration Management (MOD-INT) — DigiLockerPort implementation (P4-07). The documents module fetches a document a customer issued
// to DigiLocker through this port. It finds the tenant's active VERIFICATION.DIGILOCKER connection and calls the adapter through the registry, so
// the production guard applies to every call. It runs in the caller's transaction.
//
// The customer's authorisation goes to DigiLocker and nowhere else: it is passed to the adapter under the name `accessToken` (which the
// registry's call log redacts) and it is dropped from the result's metadata. The file that comes back is not trusted: the caller scans it.
import { AppError, type DigiLockerOutcome, type DigiLockerPort } from '@dsa/contracts';
import { findActiveConnection } from './connection-lookup';
import type { IntegrationRegistry } from './integration-registry';
import type { DigiLockerFailureData, DigiLockerSuccessData } from './providers/digilocker-adapter';

export const DIGILOCKER_CAPABILITY = 'VERIFICATION.DIGILOCKER';

export interface DigiLockerPortOptions {
  registry: IntegrationRegistry;
}

export function createDigiLockerPort(options: DigiLockerPortOptions): DigiLockerPort {
  const { registry } = options;
  return {
    async isConfigured(tx, ctx) {
      const connection = await findActiveConnection(
        registry,
        tx,
        ctx.principal.tenantId,
        DIGILOCKER_CAPABILITY,
      );
      return connection !== null && registry.unusableReason(connection) === null;
    },

    async fetchDocument(tx, ctx, request): Promise<DigiLockerOutcome> {
      const connection = await findActiveConnection(
        registry,
        tx,
        ctx.principal.tenantId,
        DIGILOCKER_CAPABILITY,
      );
      if (!connection) return { kind: 'NOT_FETCHED', provider: null, reason: 'NO_ACTIVE_CONNECTION' };
      const provider = connection.provider;
      if (registry.unusableReason(connection) !== null)
        return { kind: 'NOT_FETCHED', provider, reason: 'CONNECTION_UNUSABLE' };
      try {
        const result = await registry.executeOperation<
          { kind: 'FETCH_DOCUMENT'; documentUri: string; accessToken: string; correlationId: string },
          DigiLockerSuccessData | DigiLockerFailureData
        >(
          connection,
          DIGILOCKER_CAPABILITY,
          {
            kind: 'FETCH_DOCUMENT',
            documentUri: request.documentUri,
            accessToken: request.authorizationRef,
            correlationId: request.correlationId,
          },
          { correlationId: request.correlationId },
        );
        delete (result.metadata as { maskedPayloadSummary?: string }).maskedPayloadSummary;
        if (result.success) {
          const data = result.data as Partial<DigiLockerSuccessData> | undefined;
          if (typeof data?.contentBase64 === 'string' && typeof data.mimeType === 'string') {
            return {
              kind: 'FETCHED',
              provider,
              bytes: Buffer.from(data.contentBase64, 'base64'),
              mimeType: data.mimeType,
            };
          }
          return { kind: 'UNKNOWN', provider };
        }
        const data = result.data as Partial<DigiLockerFailureData> | undefined;
        if (data?.outcome !== 'NOT_FETCHED') return { kind: 'UNKNOWN', provider };
        const reason = data.reason;
        if (
          reason === 'AUTHORISATION_REJECTED' ||
          reason === 'DOCUMENT_NOT_FOUND' ||
          reason === 'RATE_LIMITED' ||
          reason === 'CONNECTION_UNUSABLE'
        ) {
          return { kind: 'NOT_FETCHED', provider, reason };
        }
        return { kind: 'NOT_FETCHED', provider, reason: 'PROVIDER_REFUSED' };
      } catch (err) {
        return err instanceof AppError
          ? { kind: 'NOT_FETCHED', provider, reason: 'CONNECTION_UNUSABLE' }
          : { kind: 'UNKNOWN', provider };
      }
    },
  };
}
