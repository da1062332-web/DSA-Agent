// OpenAPI paths for staff incentives (task F-04; finance lane, owner Devyani, built by Bhushan), registered from finance/openapi-paths.ts.
// Every operation here has an isolation case naming its operationId (tests/isolation/cases/staff-incentives.spec.ts).
import {
  AdjustIncentiveLineSchema,
  CancelIncentiveRunSchema,
  CreateIncentivePlanSchema,
  CreateIncentiveRunSchema,
  IncentiveLineSchema,
  IncentivePlanSchema,
  IncentiveRunDetailSchema,
  IncentiveRunSchema,
  ListIncentivePlansQuerySchema,
  ListIncentiveRunsQuerySchema,
  MyIncentiveItemSchema,
  MyIncentivesQuerySchema,
  UpdateIncentivePlanSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../http/openapi-op';

const tag = 'MOD-FIN Staff incentives';
const list = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ data: z.array(item), meta: z.object({ nextCursor: z.string().nullable(), limit: z.number() }) });

export function registerStaffIncentivePaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'get',
    path: '/v1/staff-incentives/plans',
    operationId: 'INC-GET-PLANS',
    summary: 'GET /v1/staff-incentives/plans (F-04; incentive.read)',
    tag,
    query: ListIncentivePlansQuerySchema,
    response: list(IncentivePlanSchema),
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/staff-incentives/plans',
    operationId: 'INC-POST-PLANS',
    summary:
      'POST /v1/staff-incentives/plans (a role, a metric, slabs of achievement and the months; incentive.manage)',
    tag,
    body: CreateIncentivePlanSchema,
    response: IncentivePlanSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/staff-incentives/plans/:id',
    operationId: 'INC-PUT-PLANS-BY-ID',
    summary: 'PUT /v1/staff-incentives/plans/{id} (name, slabs, cap, last month or retire; incentive.manage)',
    tag,
    body: UpdateIncentivePlanSchema,
    response: IncentivePlanSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/staff-incentives/runs',
    operationId: 'INC-GET-RUNS',
    summary: 'GET /v1/staff-incentives/runs (one per month; incentive.read)',
    tag,
    query: ListIncentiveRunsQuerySchema,
    response: list(IncentiveRunSchema),
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/staff-incentives/runs',
    operationId: 'INC-POST-RUNS',
    summary: 'POST /v1/staff-incentives/runs (prepare a month that has ended as a draft; incentive.manage)',
    tag,
    body: CreateIncentiveRunSchema,
    response: IncentiveRunDetailSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/staff-incentives/runs/:id',
    operationId: 'INC-GET-RUNS-BY-ID',
    summary:
      "GET /v1/staff-incentives/runs/{id} (the run and the lines in the reader's scope; incentive.read)",
    tag,
    response: IncentiveRunDetailSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/staff-incentives/runs/:id/approval',
    operationId: 'INC-POST-RUNS-APPROVAL',
    summary:
      'POST /v1/staff-incentives/runs/{id}/approval (by someone other than the preparer; incentive.approve, step-up)',
    tag,
    response: IncentiveRunDetailSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/staff-incentives/runs/:id/cancellation',
    operationId: 'INC-POST-RUNS-CANCELLATION',
    summary: 'POST /v1/staff-incentives/runs/{id}/cancellation (a draft, with a reason; incentive.manage)',
    tag,
    body: CancelIncentiveRunSchema,
    response: IncentiveRunDetailSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/staff-incentives/runs/:id/payroll-file',
    operationId: 'INC-GET-RUNS-PAYROLL-FILE',
    summary:
      'GET /v1/staff-incentives/runs/{id}/payroll-file (CSV of an approved month; incentive.manage or incentive.approve, export.run)',
    tag,
  });
  registerOperation(registry, {
    method: 'patch',
    path: '/v1/staff-incentives/lines/:id',
    operationId: 'INC-PATCH-LINES-BY-ID',
    summary:
      'PATCH /v1/staff-incentives/lines/{id} (an adjustment with its reason, on a draft; incentive.manage)',
    tag,
    body: AdjustIncentiveLineSchema,
    response: IncentiveLineSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/staff-incentives/me',
    operationId: 'INC-GET-ME',
    summary: "GET /v1/staff-incentives/me (the signed-in user's own lines of approved months)",
    tag,
    query: MyIncentivesQuerySchema,
    response: list(MyIncentiveItemSchema),
  });
}
