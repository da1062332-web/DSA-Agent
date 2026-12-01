// apps/api/src/modules/integrations/document-ocr-port.ts
// Module 28: Integration Management (MOD-INT) — DocumentOcrPort implementation (P4-07). The documents module has the text of a PAN card or a bank
// statement page read through this port. It finds the tenant's active STORAGE.DOC_OCR connection and calls the adapter through the registry, so
// the production guard (no simulated provider, no development vault) applies to every call. It runs in the caller's transaction.
//
// The file is sent to the vendor and returns text; nothing here stores or logs either. A read changes nothing at the vendor, so an unknown
// outcome (a timeout) is safe to try again.
import { AppError, type DocumentOcrPort, type OcrOutcome } from '@dsa/contracts';
import { findActiveConnection } from './connection-lookup';
import type { IntegrationRegistry } from './integration-registry';
import type { OcrFailureData, OcrSuccessData } from './providers/google-vision-adapter';

export const OCR_CAPABILITY = 'STORAGE.DOC_OCR';

export interface DocumentOcrPortOptions {
  registry: IntegrationRegistry;
}

export function createDocumentOcrPort(options: DocumentOcrPortOptions): DocumentOcrPort {
  const { registry } = options;
  return {
    async isConfigured(tx, ctx) {
      const connection = await findActiveConnection(registry, tx, ctx.principal.tenantId, OCR_CAPABILITY);
      return connection !== null && registry.unusableReason(connection) === null;
    },

    async recognise(tx, ctx, request): Promise<OcrOutcome> {
      const connection = await findActiveConnection(registry, tx, ctx.principal.tenantId, OCR_CAPABILITY);
      if (!connection) return { kind: 'NOT_READ', provider: null, reason: 'NO_ACTIVE_CONNECTION' };
      const provider = connection.provider;
      if (registry.unusableReason(connection) !== null)
        return { kind: 'NOT_READ', provider, reason: 'CONNECTION_UNUSABLE' };
      try {
        // The vendor call: the file leaves here, and only here.
        const result = await registry.executeOperation<
          { kind: 'READ_TEXT'; mimeType: string; contentBase64: string; correlationId: string },
          OcrSuccessData | OcrFailureData
        >(
          connection,
          OCR_CAPABILITY,
          {
            kind: 'READ_TEXT',
            mimeType: request.mimeType,
            contentBase64: Buffer.from(request.bytes).toString('base64'),
            correlationId: request.correlationId,
          },
          { correlationId: request.correlationId },
        );
        // The registry keeps a masked copy of the input in the result: for a file that is the file, so it is dropped here.
        delete (result.metadata as { maskedPayloadSummary?: string }).maskedPayloadSummary;
        if (result.success) {
          const data = result.data as Partial<OcrSuccessData> | undefined;
          return typeof data?.text === 'string'
            ? { kind: 'TEXT', provider, text: data.text }
            : { kind: 'UNKNOWN', provider };
        }
        const data = result.data as Partial<OcrFailureData> | undefined;
        if (data?.outcome !== 'NOT_READ') return { kind: 'UNKNOWN', provider };
        // Surely not read: say why in a fixed word.
        if (data.called === false) return { kind: 'NOT_READ', provider, reason: 'CONNECTION_UNUSABLE' };
        const code = result.error?.code;
        if (code === 'RATE_LIMITED') return { kind: 'NOT_READ', provider, reason: 'RATE_LIMITED' };
        if (code === 'VALIDATION_ERROR') return { kind: 'NOT_READ', provider, reason: 'UNREADABLE' };
        return { kind: 'NOT_READ', provider, reason: 'PROVIDER_REFUSED' };
      } catch (err) {
        // The registry refuses (inactive, unknown provider, production guard, vault) before any call: surely not read. Anything else may have
        // thrown after the call: unknown.
        return err instanceof AppError
          ? { kind: 'NOT_READ', provider, reason: 'CONNECTION_UNUSABLE' }
          : { kind: 'UNKNOWN', provider };
      }
    },
  };
}
