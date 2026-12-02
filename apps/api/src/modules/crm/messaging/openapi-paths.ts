// OpenAPI paths for crm/messaging (Contracts §1), registered by src/openapi.ts. Request schemas are the ones the routes
// validate with. Every /v1 operation here needs an isolation case naming its operationId (tests/isolation/cases).
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import {
  CreateDripCampaignSchema,
  DripCampaignSchema,
  ListDripCampaignsQuerySchema,
  ListDripEnrolmentsQuerySchema,
  UpdateDripCampaignSchema,
} from '@dsa/contracts';
import { JsonObject, registerOperation } from '../../../http/openapi-op';

const tag = 'MOD-MSG Messaging';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'post',
    path: '/v1/message-templates/:id/provider-sync',
    operationId: 'MSG-POST-MESSAGE-TEMPLATES-PROVIDER-SYNC',
    summary:
      'Ask the WhatsApp provider whether it has approved a template and record the answer (message_template.manage)',
    tag,
  });
  // P4-08: drip campaigns. message_template.manage changes them; message.send or message_template.manage reads them.
  registerOperation(registry, {
    method: 'post',
    path: '/v1/drip-campaigns',
    operationId: 'MSG-POST-DRIP-CAMPAIGNS',
    summary: 'Create a draft drip campaign of 1 to 7 steps (message_template.manage)',
    tag,
    body: CreateDripCampaignSchema,
    response: DripCampaignSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/drip-campaigns',
    operationId: 'MSG-GET-DRIP-CAMPAIGNS',
    summary: 'List drip campaigns (message.send or message_template.manage)',
    tag,
    query: ListDripCampaignsQuerySchema,
    response: JsonObject,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/drip-campaigns/:id',
    operationId: 'MSG-GET-DRIP-CAMPAIGNS-BY-ID',
    summary: 'Read one drip campaign with its steps (ETag)',
    tag,
    response: DripCampaignSchema,
  });
  registerOperation(registry, {
    method: 'patch',
    path: '/v1/drip-campaigns/:id',
    operationId: 'MSG-PATCH-DRIP-CAMPAIGNS-BY-ID',
    summary:
      'Change a drip campaign: the steps only while DRAFT, the name and stop switches while DRAFT or PAUSED (If-Match)',
    tag,
    body: UpdateDripCampaignSchema,
    response: DripCampaignSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/drip-campaigns/:id/activation',
    operationId: 'MSG-POST-DRIP-CAMPAIGNS-ACTIVATION',
    summary: 'Activate a draft or paused drip campaign (If-Match); every step needs an approved template',
    tag,
    response: DripCampaignSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/drip-campaigns/:id/pause',
    operationId: 'MSG-POST-DRIP-CAMPAIGNS-PAUSE',
    summary: 'Pause an active drip campaign and stop every running enrolment (If-Match)',
    tag,
    response: DripCampaignSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/drip-campaigns/:id/enrolments',
    operationId: 'MSG-GET-DRIP-CAMPAIGNS-ENROLMENTS',
    summary: 'List the enrolments of a drip campaign, with the reason a finished one stopped',
    tag,
    query: ListDripEnrolmentsQuerySchema,
    response: JsonObject,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/webhooks/messaging/:provider/:connectionPathId',
    operationId: 'MSG-POST-PUBLIC-WEBHOOKS-MESSAGING-BY-ID-BY-ID',
    summary: 'POST /public/v1/webhooks/messaging/:provider/:connectionPathId',
    tag,
    public: true,
  });
}
