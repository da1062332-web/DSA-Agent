// OpenAPI paths for crm/activities (Contracts §1), registered by src/openapi.ts. Request schemas are the ones the routes
// validate with. Every /v1 operation here needs an isolation case naming its operationId (tests/isolation/cases).
import {
  AgentNumberDtoSchema,
  ListCallsQuerySchema,
  MyAgentNumberDtoSchema,
  PutAgentNumberRequestSchema,
  RecordingLinkDtoSchema,
  StartCallRequestSchema,
  TelephonyCallDtoSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../../http/openapi-op';

const tag = 'MOD-ACT Activities';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'get',
    path: '/v1/timeline',
    operationId: 'ACT-GET-TIMELINE',
    summary: 'GET /v1/timeline',
    tag,
  });

  // P4-14 telephony dialler (owner Bhushan).
  const tel = 'MOD-ACT Telephony';
  const list = (item: z.ZodTypeAny) =>
    z.object({
      data: z.array(item),
      meta: z.object({ nextCursor: z.string().nullable(), limit: z.number() }),
    });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/telephony/calls',
    operationId: 'API-TEL-001',
    summary: 'Call a lead or customer: the provider rings your registered phone, then theirs',
    tag: tel,
    body: StartCallRequestSchema,
    response: TelephonyCallDtoSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/telephony/calls',
    operationId: 'API-TEL-004',
    summary: "A lead's or customer's call log",
    tag: tel,
    query: ListCallsQuerySchema,
    response: list(TelephonyCallDtoSchema),
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/telephony/calls/:id',
    operationId: 'API-TEL-005',
    summary: 'One call, with its live status',
    tag: tel,
    response: TelephonyCallDtoSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/telephony/calls/:id/recording-link',
    operationId: 'API-TEL-003',
    summary: "A five-minute link to a call's recording (audited)",
    tag: tel,
    response: RecordingLinkDtoSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/telephony/agent-numbers',
    operationId: 'API-TEL-006',
    summary: 'Settings > Telephony: the phone each user takes calls on (masked)',
    tag: tel,
    response: list(AgentNumberDtoSchema),
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/telephony/agent-numbers/me',
    operationId: 'API-TEL-008',
    summary: 'The phone the Call button rings (masked)',
    tag: tel,
    response: MyAgentNumberDtoSchema,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/telephony/agent-numbers/:userId',
    operationId: 'API-TEL-007',
    summary: 'Set a user\'s call phone (If-Match "0" for a new mapping)',
    tag: tel,
    body: PutAgentNumberRequestSchema,
    response: AgentNumberDtoSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/telephony/callbacks/:connectionId',
    operationId: 'API-TEL-002',
    summary: "The telephony provider's signed callback (call status, missed call, IVR choice)",
    tag: tel,
    public: true,
  });
}
