// OpenAPI registration for lender document packs (owner: Dipanshu; task P2-04). The profile is MOD-LND (catalogue routes), the
// download MOD-LCS (served by origination/applications, which owns the documents).
import {
  ErrorEnvelope,
  FormIdentityRequest,
  FormIdentityResponse,
  LenderPackProfilePutSchema,
  LenderPackProfileSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../../http/openapi-op';

export function registerLenderPackOpenApi(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lenders/:id/pack-profile',
    operationId: 'API-LND-PCK-001',
    summary:
      "The lender's pack profile (document order, file name pattern), or the default with isDefault true and version 0 (lender.read, lender.manage, config.manage or lender_case.submit)",
    tag: 'MOD-LND Lenders',
    response: LenderPackProfileSchema,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/lenders/:id/pack-profile',
    operationId: 'API-LND-PCK-002',
    summary:
      'Save the pack profile; If-Match "0" creates it for a lender on the default (lender.manage or config.manage)',
    tag: 'MOD-LND Lenders',
    body: LenderPackProfilePutSchema,
    response: LenderPackProfileSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-cases/:id/form-identity',
    operationId: 'API-LCS-FRM-001',
    summary:
      "The clear PAN, date of birth, mobile and email of each person on the case's file, for the bank application form: needs lender_case.submit and customer.reveal_sensitive, a reason, a fresh step-up and each person's SHARE_WITH_LENDER consent for the case's banking partner; a person without consent or outside the caller's customer scope is withheld, not an error; audited by field name; no-store, no Idempotency-Key",
    tag: 'MOD-LCS Lender Cases',
    body: FormIdentityRequest,
    response: FormIdentityResponse,
  });
  const error = (description: string) => ({
    description,
    content: { 'application/json': { schema: ErrorEnvelope } },
  });
  registry.registerPath({
    method: 'get',
    path: '/v1/lender-cases/{id}/pack',
    operationId: 'API-LCS-PCK-001',
    summary:
      "Download the case's frozen submission package as one ZIP, files ordered and named by the lender's pack profile, or as one merged PDF when the profile asks for it; audited (lender_case.submit)",
    tags: ['MOD-LCS Lender Cases'],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: {
        description:
          'The ZIP or the merged PDF. X-Package-Id and X-Manifest-Sha256 name the frozen package it was built from.',
        content: {
          'application/zip': { schema: { type: 'string', format: 'binary' } },
          'application/pdf': { schema: { type: 'string', format: 'binary' } },
        },
      },
      401: error('Not authenticated'),
      403: error('Missing permission'),
      404: error('Not found, or outside the caller tenant or scope'),
      409: error(
        'No frozen package (INVALID_STATE), a listed file is gone or cannot be merged into a PDF (INVALID_STATE), or the manifest or a file no longer matches its checksum (CONTENT_HASH_MISMATCH)',
      ),
    },
  });
}
