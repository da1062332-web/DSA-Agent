// OpenAPI paths for crm/visits (task F-06, owner Bhushan), registered by src/openapi.ts. Every /v1 operation here needs an isolation case
// naming its operationId (tests/isolation/cases/visits.spec.ts).
import {
  CreateVisitPlanSchema,
  ListVisitPlansQuerySchema,
  MarkMissedSchema,
  MarkVisitedSchema,
  UpdateVisitPlanSchema,
  VisitPlanSchema,
  VisitSummaryQuerySchema,
  VisitSummaryRowSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../../http/openapi-op';

const tag = 'MOD-VIS Field visits';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'post',
    path: '/v1/visit-plans',
    operationId: 'VIS-POST-VISIT-PLANS',
    summary: 'POST /v1/visit-plans (plan a field visit to a lead or loan application)',
    tag,
    body: CreateVisitPlanSchema,
    response: VisitPlanSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/visit-plans',
    operationId: 'VIS-GET-VISIT-PLANS',
    summary: "GET /v1/visit-plans (the caller's day of visits, or another person's with attendance.manage)",
    tag,
    query: ListVisitPlansQuerySchema,
    response: z.object({
      data: z.array(VisitPlanSchema),
      meta: z.object({ nextCursor: z.string().nullable(), limit: z.number() }),
    }),
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/visit-plans/summary',
    operationId: 'VIS-GET-VISIT-PLANS-SUMMARY',
    summary:
      'GET /v1/visit-plans/summary (planned against done per person for the people the caller manages)',
    tag,
    query: VisitSummaryQuerySchema,
    response: z.object({ data: z.array(VisitSummaryRowSchema) }),
  });
  registerOperation(registry, {
    method: 'patch',
    path: '/v1/visit-plans/:id',
    operationId: 'VIS-PATCH-VISIT-PLANS-BY-ID',
    summary: 'PATCH /v1/visit-plans/:id (reorder or cancel a planned visit)',
    tag,
    body: UpdateVisitPlanSchema,
    response: VisitPlanSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/visit-plans/:id/visited',
    operationId: 'VIS-POST-VISIT-PLANS-BY-ID-VISITED',
    summary:
      'POST /v1/visit-plans/:id/visited (mark visited: a VISIT activity, a location only with consent)',
    tag,
    body: MarkVisitedSchema,
    response: VisitPlanSchema,
    idempotent: true,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/visit-plans/:id/missed',
    operationId: 'VIS-POST-VISIT-PLANS-BY-ID-MISSED',
    summary: 'POST /v1/visit-plans/:id/missed (mark missed with a reason; raises one follow-up task)',
    tag,
    body: MarkMissedSchema,
    response: VisitPlanSchema,
    ifMatch: true,
  });
}
