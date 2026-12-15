// OpenAPI paths for origination/verifications (Contracts §1), registered by src/openapi.ts. Request schemas are the ones the routes
// validate with. Every /v1 operation here needs an isolation case naming its operationId (tests/isolation/cases).
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import {
  CreateVerificationSchema,
  CreditReportSchema,
  LatestCreditReportQuerySchema,
  ListCreditReportsQuerySchema,
  ListCreditReportsResponseSchema,
  ListVerificationsQuerySchema,
  PullCreditReportSchema,
  RunVerificationCheckSchema,
} from '@dsa/contracts';
import { registerOperation } from '../../../http/openapi-op';

const tag = 'MOD-VER Verification';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'post',
    path: '/v1/verifications',
    operationId: 'API-VER-001',
    summary: 'POST /v1/verifications',
    tag,
    body: CreateVerificationSchema,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/verifications/checks',
    operationId: 'API-VER-003',
    summary: 'POST /v1/verifications/checks',
    tag,
    body: RunVerificationCheckSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/verifications',
    operationId: 'API-VER-002',
    summary: 'GET /v1/verifications',
    tag,
    query: ListVerificationsQuerySchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/verifications/:id',
    operationId: 'VER-GET-VERIFICATIONS-BY-ID',
    summary: 'GET /v1/verifications/:id',
    tag,
  });

  // P1-05 credit-bureau soft pull. The body of the POST carries a PAN and a date of birth: sent to the bureau, never stored or returned.
  registerOperation(registry, {
    method: 'post',
    path: '/v1/customers/:id/credit-reports',
    operationId: 'API-CRP-001',
    summary: 'POST /v1/customers/{id}/credit-reports',
    tag,
    body: PullCreditReportSchema,
    response: CreditReportSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/customers/:id/credit-reports/latest',
    operationId: 'API-CRP-002',
    summary:
      'GET /v1/customers/{id}/credit-reports/latest: the newest report; 204 (no body) when none has been pulled yet',
    tag,
    query: LatestCreditReportQuerySchema,
    response: CreditReportSchema,
    emptyDescription: 'The customer is in the caller scope and no report has been pulled yet (no body)',
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/customers/:id/credit-reports',
    operationId: 'API-CRP-003',
    summary: 'GET /v1/customers/{id}/credit-reports',
    tag,
    query: ListCreditReportsQuerySchema,
    response: ListCreditReportsResponseSchema,
  });
}
