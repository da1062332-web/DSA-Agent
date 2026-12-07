// OpenAPI registration for P4-04 product variants (owner: Dipanshu). The variant fields on create and edit are part of the
// ApplicationCreate and ApplicationPatch schemas; these are the variant's own endpoints.
import {
  InsuranceLineInputSchema,
  InsuranceLineListSchema,
  InsuranceLineSchema,
  TopUpCandidateSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../../http/openapi-op';

export function registerVariantOpenApi(registry: OpenAPIRegistry): void {
  const tag = 'Applications';
  registerOperation(registry, {
    method: 'get',
    path: '/v1/customers/:id/top-up-candidates',
    operationId: 'API-APP-VAR-001',
    summary:
      "A customer's partly or fully disbursed applications a top-up can point at, within the caller's scope (application.read); an unknown customer is 404",
    tag,
    response: z.object({
      data: z.array(TopUpCandidateSchema),
      meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
    }),
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/applications/:id/insurance-lines',
    operationId: 'API-APP-VAR-002',
    summary:
      'Insurance sold with the loan, each with the commission category it is paid under (application.read)',
    tag,
    response: InsuranceLineListSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/applications/:id/insurance-lines',
    operationId: 'API-APP-VAR-003',
    summary:
      'Add an insurance line: credit life, health or property, premium and provider (application.update; not on a closed file; at most 10)',
    tag,
    body: InsuranceLineInputSchema,
    response: InsuranceLineSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'delete',
    path: '/v1/applications/:id/insurance-lines/:lineId',
    operationId: 'API-APP-VAR-004',
    summary: 'Remove an insurance line; the row is kept for the audit trail (application.update; 204)',
    tag,
    status: 204,
  });
}
