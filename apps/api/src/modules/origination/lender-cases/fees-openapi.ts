// apps/api/src/modules/origination/lender-cases/fees-openapi.ts — owner: Devyani (MOD-LNC, P4-09).
// Registered from openapi.ts by one line. Every path here must also appear in tests/isolation/sweep-map.ts: the
// sweep walks the generated spec, so an operation that is not registered is an operation nothing checks for tenant
// isolation — which is how five of my P2-01 endpoints went unswept until I noticed.
import {
  CreateLenderFeeInputSchema,
  LenderFeeListResponseSchema,
  LenderFeeResponseSchema,
  UpdateLenderFeeInputSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';

const TAG = 'MOD-LCS Lender Cases';
const json = <T extends z.ZodTypeAny>(schema: T) => ({ 'application/json': { schema } });

export function registerLenderFeeOpenApi(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/v1/lender-cases/{id}/fees',
    operationId: 'API-LCS-011',
    summary: 'API-LCS-011: List the fees a lender charged on a case',
    description:
      'Fees the LENDER collected from the borrower (IMD, login, processing). The DSA records them and never ' +
      'collects them: under the RBI Digital Lending Directions it must not hold or route borrower loan money.',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: {
        description: 'Every fee on the case, each judged overdue against one day',
        content: json(LenderFeeListResponseSchema),
      },
      404: { description: 'No such lender case in this tenant' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/lender-cases/{id}/fees',
    operationId: 'API-LCS-012',
    summary: 'API-LCS-012: Record a fee the lender charged',
    description:
      'Records what the lender charged and, once known, the lender’s own receipt reference. This endpoint ' +
      'takes no payment and calls no gateway. A receipt reference that looks like an account number or a UTR is ' +
      'refused with 422: UTR, loan account and bank details are not stored in the MVP.',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: json(CreateLenderFeeInputSchema) },
    },
    responses: {
      201: { description: 'Recorded', content: json(LenderFeeResponseSchema) },
      404: { description: 'No such lender case in this tenant' },
      422: { description: 'A dated status without its date, or an account-shaped receipt reference' },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/lender-cases/{id}/fees/{feeId}',
    operationId: 'API-LCS-013',
    summary: 'API-LCS-013: Update a recorded lender fee',
    description:
      'Nested under its case on purpose: a fee id on its own would let somebody probe for fees on cases they ' +
      'cannot see. A fee is never deleted — one raised in error is WAIVED, so the audit trail keeps its subject.',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string(), feeId: z.string() }),
      headers: z.object({ 'If-Match': z.string() }),
      body: { content: json(UpdateLenderFeeInputSchema) },
    },
    responses: {
      200: { description: 'Updated', content: json(LenderFeeResponseSchema) },
      404: { description: 'No such fee on that lender case in this tenant' },
      409: { description: 'The fee changed since the ETag was read' },
      422: { description: 'A dated status without its date, or an account-shaped receipt reference' },
    },
  });
}
