// apps/api/src/modules/origination/sanctions/post-sanction-openapi.ts — owner: Devyani (MOD-SND, P4-10).
// Registered from openapi.ts by one line. Every path here must also appear in tests/isolation/sweep-map.ts: the
// sweep walks the generated spec, so an operation that is not registered is an operation nothing checks for
// tenant isolation — which is how five of my P2-01 endpoints went unswept until I noticed.
import {
  CreateOtcPddItemInputSchema,
  CreateSanctionConditionInputSchema,
  OtcPddItemResponseSchema,
  PostSanctionStateResponseSchema,
  SanctionConditionResponseSchema,
  SanctionOfferResponseSchema,
  SaveSanctionOfferInputSchema,
  UpdateOtcPddItemInputSchema,
  UpdatePostSanctionStateInputSchema,
  UpdateSanctionConditionInputSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';

const TAG = 'MOD-SND Sanctions & Disbursement';
const json = <T extends z.ZodTypeAny>(schema: T) => ({ 'application/json': { schema } });

export function registerPostSanctionOpenApi(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/v1/sanctions/{id}/post-sanction',
    operationId: 'API-SND-007',
    summary: 'API-SND-007: Read the post-sanction tab (state, offer, conditions, documents)',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: {
        description: 'Everything tracked between the sanction letter and disbursal',
        content: json(
          z.object({
            state: PostSanctionStateResponseSchema,
            offer: SanctionOfferResponseSchema.nullable(),
            conditions: z.array(SanctionConditionResponseSchema),
            items: z.array(OtcPddItemResponseSchema),
          }),
        ),
      },
      404: { description: 'No such sanction in this tenant' },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/sanctions/{id}/post-sanction',
    operationId: 'API-SND-008',
    summary: 'API-SND-008: Record mandate and e-signature state',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      headers: z.object({ 'If-Match': z.string() }),
      body: { content: json(UpdatePostSanctionStateInputSchema) },
    },
    responses: {
      200: { description: 'Updated', content: json(PostSanctionStateResponseSchema) },
      409: { description: 'The sanction changed since the ETag was read' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/sanctions/{id}/conditions',
    operationId: 'API-SND-009',
    summary: 'API-SND-009: Track a sanction condition',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: json(CreateSanctionConditionInputSchema) },
    },
    responses: { 201: { description: 'Condition tracked', content: json(SanctionConditionResponseSchema) } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/conditions/{id}',
    operationId: 'API-SND-010',
    summary: 'API-SND-010: Update a sanction condition',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      headers: z.object({ 'If-Match': z.string() }),
      body: { content: json(UpdateSanctionConditionInputSchema) },
    },
    responses: {
      200: { description: 'Updated', content: json(SanctionConditionResponseSchema) },
      409: { description: 'The condition changed since the ETag was read' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/sanctions/{id}/pdd-items',
    operationId: 'API-SND-011',
    summary: 'API-SND-011: Track a document due before (OTC) or after (PDD) disbursal',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: json(CreateOtcPddItemInputSchema) },
    },
    responses: { 201: { description: 'Document tracked', content: json(OtcPddItemResponseSchema) } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/pdd-items/{id}',
    operationId: 'API-SND-012',
    summary: 'API-SND-012: Update an OTC or PDD document',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      headers: z.object({ 'If-Match': z.string() }),
      body: { content: json(UpdateOtcPddItemInputSchema) },
    },
    responses: {
      200: { description: 'Updated', content: json(OtcPddItemResponseSchema) },
      409: { description: 'The document changed since the ETag was read' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/sanctions/{id}/offer',
    operationId: 'API-SND-013',
    summary: 'API-SND-013: Record the final offer',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: json(SaveSanctionOfferInputSchema) },
    },
    responses: {
      201: { description: 'Offer recorded', content: json(SanctionOfferResponseSchema) },
      409: { description: 'This sanction already has an offer' },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/sanctions/{id}/offer',
    operationId: 'API-SND-014',
    summary: 'API-SND-014: Replace the final offer',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      headers: z.object({ 'If-Match': z.string() }),
      body: { content: json(SaveSanctionOfferInputSchema) },
    },
    responses: {
      200: { description: 'Replaced', content: json(SanctionOfferResponseSchema) },
      404: { description: 'No offer recorded for this sanction yet' },
    },
  });
}
