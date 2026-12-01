// OpenAPI registration for the DSA dashboards (owner: Dipanshu; task P2-05). Read-only, report.read with the caller's scope.
import {
  CommissionGapDtoSchema,
  DsaDashboardQuerySchema,
  DsaDrilldownListSchema,
  DsaDrilldownQuerySchema,
  LenderFunnelDtoSchema,
  TurnaroundDtoSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { registerOperation } from '../../http/openapi-op';

export function registerDsaDashboardOpenApi(registry: OpenAPIRegistry): void {
  const tag = 'Reporting';
  const scope =
    'report.read (or report.manage / config.manage); TENANT scope sees the organisation, BRANCH scope its branches, OWN scope the caller only; a branch or user outside the scope is 404';
  registerOperation(registry, {
    method: 'get',
    path: '/v1/reporting/lender-funnel',
    operationId: 'API-RPT-DSA-001',
    summary: `Funnel and conversion by lender for a month against the month before: leads, logins, sanctioned, disbursed (${scope})`,
    tag,
    query: DsaDashboardQuerySchema,
    response: LenderFunnelDtoSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/reporting/commission-gap',
    operationId: 'API-RPT-DSA-002',
    summary: `Commission earned against received per lender for a month, with the six months ending at it (${scope})`,
    tag,
    query: DsaDashboardQuerySchema,
    response: CommissionGapDtoSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/reporting/turnaround',
    operationId: 'API-RPT-DSA-003',
    summary: `Turnaround in working days per stage and lender, for stages that ended in the month, counted with the tenant business calendar or the default bank calendar (${scope})`,
    tag,
    query: DsaDashboardQuerySchema,
    response: TurnaroundDtoSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/reporting/drilldown',
    operationId: 'API-RPT-DSA-004',
    summary: `The level below the scope (organisation → branches, branch → RMs) with each card's headline figure; cursor-paginated (${scope})`,
    tag,
    query: DsaDrilldownQuerySchema,
    response: DsaDrilldownListSchema,
  });
}
