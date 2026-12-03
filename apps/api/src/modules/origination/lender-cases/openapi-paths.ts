// OpenAPI paths for origination/lender-cases (Contracts §1), registered by src/openapi.ts. Request schemas are the ones the routes
// validate with. Every /v1 operation here needs an isolation case naming its operationId (tests/isolation/cases).
import { LenderCaseResourceSchema, LenderDedupeResultCreateSchema } from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../../http/openapi-op';

const tag = 'MOD-LCS Lender Cases';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-cases',
    operationId: 'LCS-GET-LENDER-CASES',
    summary: 'GET /v1/lender-cases',
    tag,
    query: z.object({
      status: z.string().optional(),
      lenderId: z.string().optional(),
      applicationId: z.string().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      cursor: z.string().optional(),
    }),
    response: z.object({
      data: z.array(LenderCaseResourceSchema),
      meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
    }),
  });
  // P4-03 (Bhushan): lender dedupe answers.
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-cases/:id/dedupe-results',
    operationId: 'API-DDP-001',
    summary:
      "Record the lender's dedupe answer on a case: CLEAR, MATCH or NEGATIVE; the lender's reference is stored masked (lender_case.update_status)",
    tag,
    body: LenderDedupeResultCreateSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-cases/:id/dedupe-results',
    operationId: 'API-DDP-002',
    summary:
      "Every dedupe match for the deal: the case's lender answers and the CRM's own matches for its customer and lead (lender_case.read)",
    tag,
  });
}
