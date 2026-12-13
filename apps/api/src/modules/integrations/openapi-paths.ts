// OpenAPI paths for integrations (Contracts §1), registered by src/openapi.ts. Request schemas are the ones the routes
// validate with. Every /v1 operation here needs an isolation case naming its operationId (tests/isolation/cases).
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import {
  AcceptLenderEmailSchema,
  ConfigureIntegrationRequestSchema,
  InboundLenderEmailPayloadSchema,
  InboundLenderEmailSchema,
  LenderEmailInboxSchema,
  LenderEmailInboxSecretSchema,
  LenderEmailListQuerySchema,
  LenderEmailRuleSchema,
  LenderEmailServiceStateSchema,
  PutLenderEmailInboxSchema,
  PutLenderEmailRuleSchema,
  RejectLenderEmailSchema,
  listResponse,
  CreateNegativeListEntrySchema,
  DeactivateNegativeListEntrySchema,
  FraudCheckListQuerySchema,
  FraudCheckListSchema,
  FraudCheckOverrideResultSchema,
  FraudCheckResourceSchema,
  LenderApiConnectionResourceSchema,
  LenderApiTestResultSchema,
  LenderApiWebhookPayloadSchema,
  LenderCaseApiStatusSchema,
  ListIntegrationsQuerySchema,
  NegativeListEntryResourceSchema,
  NegativeListPageSchema,
  NegativeListQuerySchema,
  OverrideFraudCheckSchema,
  PutLenderApiConnectionSchema,
  RunFraudCheckSchema,
} from '@dsa/contracts';
import { registerOperation } from '../../http/openapi-op';

const tag = 'MOD-INT Integrations';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'get',
    path: '/v1/integrations/capabilities',
    operationId: 'INT-GET-INTEGRATIONS-CAPABILITIES',
    summary: 'GET /v1/integrations/capabilities',
    tag,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/integrations',
    operationId: 'API-INT-001',
    summary: 'GET /v1/integrations',
    tag,
    query: ListIntegrationsQuerySchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/integrations/:provider',
    operationId: 'INT-GET-INTEGRATIONS-BY-ID',
    summary: 'GET /v1/integrations/:provider',
    tag,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/integrations/:provider',
    operationId: 'API-INT-002',
    summary: 'PUT /v1/integrations/:provider',
    tag,
    body: ConfigureIntegrationRequestSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/integrations/:provider/ping',
    operationId: 'INT-POST-INTEGRATIONS-BY-ID-PING',
    summary: 'POST /v1/integrations/:provider/ping',
    tag,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/webhooks/:provider/:connectionPathId',
    operationId: 'API-INT-006',
    summary:
      'Inbound provider webhook: X-Webhook-Signature v1=HMAC(secret, timestamp.body), timestamp within 5 minutes, de-duplicated by X-Webhook-Id',
    tag,
    public: true,
  });
  // P4-11: the lender API connection and the case's view of it.
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lenders/:id/api-connection',
    operationId: 'API-LAC-001',
    summary: "The lender's API connection (provider, status map, webhook path, last sync): integration.read",
    tag,
    response: LenderApiConnectionResourceSchema,
    emptyDescription: 'The banking partner has no API connection yet (no body)',
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/lenders/:id/api-connection',
    operationId: 'API-LAC-002',
    summary:
      "Create or replace the lender's API connection for one environment (integration.manage); If-Match when it exists",
    tag,
    body: PutLenderApiConnectionSchema,
    response: LenderApiConnectionResourceSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lenders/:id/api-connection/test',
    operationId: 'API-LAC-003',
    summary: "Ask the lender's API whether it answers (integration.manage)",
    tag,
    idempotent: true,
    response: LenderApiTestResultSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-cases/:id/api-status',
    operationId: 'API-LAC-004',
    summary: "Whether the case is fed by its lender's API and when it last synced (lender_case.read)",
    tag,
    response: LenderCaseApiStatusSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-cases/:id/api-push',
    operationId: 'API-LAC-005',
    summary: 'Push a case submitted by the API channel to the lender again (lender_case.submit)',
    tag,
    idempotent: true,
    status: 202,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/lender-api/webhooks/:pathId',
    operationId: 'API-LAC-006',
    summary:
      "A lender's signed status update: X-Lender-Signature v1=HMAC(apiSecret, timestamp.body), timestamp within 5 minutes, de-duplicated by X-Lender-Event-Id",
    tag,
    body: LenderApiWebhookPayloadSchema,
    public: true,
  });
  // P4-16: the fraud and risk check of an application, and the negative list.
  registerOperation(registry, {
    method: 'get',
    path: '/v1/applications/:id/fraud-check',
    operationId: 'API-FRD-001',
    summary:
      'The latest fraud and risk check of an application: band, hits with reasons, vendor result, hold, override (fraud.read)',
    tag,
    response: FraudCheckResourceSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/applications/:id/fraud-checks',
    operationId: 'API-FRD-002',
    summary: 'The fraud and risk checks of an application, newest first (fraud.read)',
    tag,
    query: FraudCheckListQuerySchema,
    response: FraudCheckListSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/applications/:id/fraud-checks',
    operationId: 'API-FRD-003',
    summary: 'Run the fraud and risk check of an application now; a HIGH result puts it on hold (fraud.read)',
    tag,
    idempotent: true,
    body: RunFraudCheckSchema,
    response: FraudCheckResourceSchema,
    status: 201,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/applications/:id/fraud-checks/:checkId/override',
    operationId: 'API-FRD-004',
    summary:
      'Override the latest HIGH fraud result with a reason; lifts the hold the check put (fraud.override)',
    tag,
    idempotent: true,
    ifMatch: true,
    body: OverrideFraudCheckSchema,
    response: FraudCheckOverrideResultSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/fraud/negative-list',
    operationId: 'API-FRD-005',
    summary: 'The negative list: masked hints and reasons, never the values (fraud.read)',
    tag,
    query: NegativeListQuerySchema,
    response: NegativeListPageSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/fraud/negative-list',
    operationId: 'API-FRD-006',
    summary:
      'Add a mobile number, e-mail address, PAN or employer to the negative list, or switch a removed one on again (fraud.override)',
    tag,
    idempotent: true,
    body: CreateNegativeListEntrySchema,
    response: NegativeListEntryResourceSchema,
    status: 201,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/fraud/negative-list/:id/deactivate',
    operationId: 'API-FRD-007',
    summary: 'Switch a negative-list entry off, with a reason (fraud.override)',
    tag,
    idempotent: true,
    ifMatch: true,
    body: DeactivateNegativeListEntrySchema,
    response: NegativeListEntryResourceSchema,
  });
  // F-05: lender status from email (Prathamesh's lane, built by Dipanshu).
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-email/inbox',
    operationId: 'API-LEM-001',
    summary:
      "The tenant's inbound lender email address: whether it is on, its path and the signing secret's hint (integration.read)",
    tag,
    response: LenderEmailInboxSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-email/inbox/secret',
    operationId: 'API-LEM-002',
    summary:
      'Create the inbound address, or rotate its signing secret (integration.manage). The secret is in this answer only; If-Match once the address exists',
    tag,
    ifMatch: true,
    response: LenderEmailInboxSecretSchema,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/lender-email/inbox',
    operationId: 'API-LEM-003',
    summary: 'Switch the inbound lender email address on or off (integration.manage)',
    tag,
    ifMatch: true,
    body: PutLenderEmailInboxSchema,
    response: LenderEmailInboxSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lenders/:id/email-rule',
    operationId: 'API-LEM-004',
    summary:
      "How this lender's emails are read: sender domain, subject phrase, reference pattern, status words (integration.read)",
    tag,
    response: LenderEmailRuleSchema,
    emptyDescription: 'The banking partner has no email rule yet (no body)',
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/lenders/:id/email-rule',
    operationId: 'API-LEM-005',
    summary: "Create or replace this lender's email rule (integration.manage); If-Match when it exists",
    tag,
    ifMatch: true,
    body: PutLenderEmailRuleSchema,
    response: LenderEmailRuleSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-emails',
    operationId: 'API-LEM-006',
    summary: 'The lender email review queue, newest first (lender_case.update_status or integration.manage)',
    tag,
    query: LenderEmailListQuerySchema,
    response: listResponse(InboundLenderEmailSchema),
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-emails/:id',
    operationId: 'API-LEM-007',
    summary:
      'One lender email: what was read from it and what became of it (lender_case.update_status or integration.manage)',
    tag,
    response: InboundLenderEmailSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-emails/:id/accept',
    operationId: 'API-LEM-008',
    summary:
      'Apply the email to a case (the suggested or a corrected case and status), as the person accepting: lender_case.update_status',
    tag,
    ifMatch: true,
    body: AcceptLenderEmailSchema,
    response: InboundLenderEmailSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-emails/:id/reject',
    operationId: 'API-LEM-009',
    summary: 'Reject the email: nothing is applied (lender_case.update_status)',
    tag,
    ifMatch: true,
    body: RejectLenderEmailSchema,
    response: InboundLenderEmailSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/lender-email/inbound/:pathId',
    operationId: 'API-LEM-010',
    summary:
      "A lender's email from the tenant's email provider: X-Email-Timestamp, X-Email-Signature v1=HMAC-SHA256(secret, timestamp + '.' + raw body). A repeated messageId changes nothing",
    tag,
    public: true,
    body: InboundLenderEmailPayloadSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-email/status',
    operationId: 'API-LEM-011',
    summary:
      'Whether lender emails can arrive and when the last one did (lender_case.update_status, integration.read or integration.manage)',
    tag,
    response: LenderEmailServiceStateSchema,
  });
}
