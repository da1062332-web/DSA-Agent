// OpenAPI registration for the fee and interest disclosure (RBI 101N; migration 0174). Swagger group: MOD-APP Loan Applications.
import { FeeDisclosureSchema, RecordFeeDisclosureSchema, listResponse } from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { registerOperation } from '../../../http/openapi-op';

export function registerFeeDisclosureOpenApi(registry: OpenAPIRegistry): void {
  const tag = 'MOD-APP Loan Applications';
  registerOperation(registry, {
    method: 'post',
    path: '/v1/applications/:id/fee-disclosures',
    operationId: 'API-APP-FDC-001',
    summary:
      "Record that the customer was shown a lender's interest rate range, processing fee and EMI range (RBI 101N); figures copied from the latest lender match unless terms are given (lender_match.run or lender_case.submit)",
    tag,
    body: RecordFeeDisclosureSchema,
    response: FeeDisclosureSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/applications/:id/fee-disclosures',
    operationId: 'API-APP-FDC-002',
    summary: "The application's fee disclosures, newest first",
    tag,
    response: listResponse(FeeDisclosureSchema),
  });
}
