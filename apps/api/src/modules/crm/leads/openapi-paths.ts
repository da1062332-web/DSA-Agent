// OpenAPI paths for crm/leads (Contracts §1), registered by src/openapi.ts. Request schemas are the ones the routes
// validate with. Every /v1 operation here needs an isolation case naming its operationId (tests/isolation/cases).
import {
  AssignCallingEntriesResultSchema,
  AssignCallingEntriesSchema,
  CallingAssigneesResponseSchema,
  CallingEntriesResponseSchema,
  CallingListEntriesQuerySchema,
  CallingListQuerySchema,
  CallingListsResponseSchema,
  CallingOutcomeInputSchema,
  CallingOutcomeResultSchema,
  CallingPhoneSchema,
  CreateCallingListSchema,
  CreatedCallingListSchema,
  MyCallingEntriesQuerySchema,
  CallOutcomeInputSchema,
  LeadHandoverInputSchema,
  LeadSourceConnectorCreateSchema,
  LeadSourceConnectorPatchSchema,
  LeadSourceEventQuerySchema,
  LeadSourceSecretRotateSchema,
  ReasonMasterCreateSchema,
  ReasonMasterListQuerySchema,
  ReasonMasterPatchSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { registerOperation } from '../../../http/openapi-op';
import {
  ApplyLinkCreate,
  BulkLeadAssignment,
  DuplicateResolution,
  DuplicateReviewQuery,
  LeadReroute,
  LeadRestore,
  PublicApplySubmission,
} from './lead-extras';

const tag = 'MOD-LEAD Leads';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'post',
    path: '/v1/leads/:id/conversions',
    operationId: 'LEAD-POST-LEADS-BY-ID-CONVERSIONS',
    summary: 'POST /v1/leads/:id/conversions',
    tag,
    idempotent: true,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/apply-links',
    operationId: 'API-LEAD-010',
    summary: 'Create an Apply Link for public enquiries in a branch (lead.create). The token is shown once',
    tag,
    body: ApplyLinkCreate,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/apply/:token',
    operationId: 'API-LEAD-011',
    summary:
      'Public enquiry through an Apply Link: creates a lead with consent in the link branch (rate limited; honeypot)',
    tag,
    body: PublicApplySubmission,
    status: 201,
    public: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/duplicate-reviews',
    operationId: 'API-LEAD-008',
    summary:
      'Duplicate review queue (lead.merge; cursor): lead pairs, or customer pairs (subject=CUSTOMER, same PAN), with the match reasons',
    tag,
    query: DuplicateReviewQuery,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/duplicate-reviews/:id/resolution',
    operationId: 'API-LEAD-009',
    summary:
      'Merge (the other lead becomes MERGED) or dismiss a lead pair; confirm or dismiss a customer pair (never merged); with a reason (lead.merge)',
    tag,
    body: DuplicateResolution,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/leads/:id/reroute',
    operationId: 'API-LEAD-012',
    summary: 'Re-run the routing decision (DK-lead.assignment) for an open lead (lead.assign)',
    tag,
    body: LeadReroute,
    idempotent: true,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/leads/bulk-assignments',
    operationId: 'API-LEAD-013',
    summary: 'Assign up to 200 leads to one user or queue, all or nothing (lead.assign)',
    tag,
    body: BulkLeadAssignment,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/leads/:id/restore',
    operationId: 'API-LEAD-014',
    summary: 'Restore an archived lead to the state it was archived from (lead.archive)',
    tag,
    body: LeadRestore,
    ifMatch: true,
  });
  // P3-01 telecaller flow (telecalling.ts).
  registerOperation(registry, {
    method: 'post',
    path: '/v1/leads/:id/call-outcomes',
    operationId: 'API-LEAD-015',
    summary:
      'Log a call outcome: a CALL activity, the attempt count and state, and a callback reminder task for CALLBACK_REQUESTED (lead.update)',
    tag,
    body: CallOutcomeInputSchema,
    idempotent: true,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/leads/:id/handover',
    operationId: 'API-LEAD-016',
    summary:
      'Hand the lead to a relationship manager of its branch with one follow-up task due tomorrow (lead.update)',
    tag,
    body: LeadHandoverInputSchema,
    idempotent: true,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/leads/:id/phone-reveal',
    operationId: 'API-LEAD-017',
    summary:
      'Show the full mobile number of an open lead to the person about to call it; audited, no-store (lead.update, contact consent)',
    tag,
  });
  // Calling lists (calling-list.ts, migration 0194).
  registerOperation(registry, {
    method: 'post',
    path: '/v1/calling-lists',
    operationId: 'API-CALL-001',
    summary: 'Upload a CSV of names and mobile numbers into a calling list (calling_list.manage)',
    tag,
    body: CreateCallingListSchema,
    response: CreatedCallingListSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/calling-lists',
    operationId: 'API-CALL-002',
    summary: 'Calling lists, newest first, with how their entries stand (calling_list.manage)',
    tag,
    query: CallingListQuerySchema,
    response: CallingListsResponseSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/calling-lists/:id/entries',
    operationId: 'API-CALL-003',
    summary: 'The entries of one calling list, numbers masked (calling_list.manage)',
    tag,
    query: CallingListEntriesQuerySchema,
    response: CallingEntriesResponseSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/calling-lists/:id/assignments',
    operationId: 'API-CALL-004',
    summary: 'Give entries to one telecaller, or share them out equally (calling_list.manage)',
    tag,
    body: AssignCallingEntriesSchema,
    response: AssignCallingEntriesResultSchema,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/calling-list-assignees',
    operationId: 'API-CALL-005',
    summary: 'Who can be given entries: active staff holding calling_list.work (calling_list.manage)',
    tag,
    response: CallingAssigneesResponseSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/calling-list-entries',
    operationId: 'API-CALL-006',
    summary: "The caller's own entries, numbers masked (calling_list.work)",
    tag,
    query: MyCallingEntriesQuerySchema,
    response: CallingEntriesResponseSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/calling-list-entries/:id/phone-reveal',
    operationId: 'API-CALL-007',
    summary:
      'Show the full number of an own open entry; audited, no-store, calling hours only (calling_list.work)',
    tag,
    response: CallingPhoneSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/calling-list-entries/:id/outcomes',
    operationId: 'API-CALL-008',
    summary: 'Record what happened on a call; only INTERESTED creates a lead (calling_list.work)',
    tag,
    body: CallingOutcomeInputSchema,
    response: CallingOutcomeResultSchema,
    idempotent: true,
    ifMatch: true,
  });
  // P4-01 reason masters and the follow-up thread (reason-masters.ts).
  registerOperation(registry, {
    method: 'get',
    path: '/v1/reason-masters',
    operationId: 'API-RSN-001',
    summary:
      'The tenant reason lists (not interested, disqualified, qualified not converted, lender rejected); retired ones with includeRetired=true',
    tag,
    query: ReasonMasterListQuerySchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/reason-masters',
    operationId: 'API-RSN-002',
    summary: 'Add a reason to one of the lists (config.manage); at most 50 per list',
    tag,
    body: ReasonMasterCreateSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'patch',
    path: '/v1/reason-masters/:id',
    operationId: 'API-RSN-003',
    summary:
      'Rename, reorder, retire or reactivate a reason (config.manage); a retired reason stays on old leads but cannot be picked',
    tag,
    body: ReasonMasterPatchSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/leads/:id/enquiry-history',
    operationId: 'API-LEAD-018',
    summary:
      'The follow-up thread of a lead: enquiry outcomes and disqualifications with their reasons (lead.read)',
    tag,
  });
  // P4-02 lead-capture connectors (lead-sources.ts).
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lead-sources',
    operationId: 'API-LSC-001',
    summary:
      'The lead-capture connectors of the tenant, with their webhook path and last event (integration.manage or integration.read)',
    tag,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lead-sources',
    operationId: 'API-LSC-002',
    summary:
      'Create a lead-capture connector (integration.manage). A generated signing secret is in this answer only; Facebook takes the app secret',
    tag,
    body: LeadSourceConnectorCreateSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'patch',
    path: '/v1/lead-sources/:id',
    operationId: 'API-LSC-003',
    summary:
      'Change a connector: name, branch, default product and campaign, notice version, field mapping, active (integration.manage)',
    tag,
    body: LeadSourceConnectorPatchSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lead-sources/:id/secret',
    operationId: 'API-LSC-004',
    summary: 'Replace the signing secret (integration.manage); a generated secret is in this answer only',
    tag,
    body: LeadSourceSecretRotateSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lead-sources/:id/events',
    operationId: 'API-LSC-005',
    summary:
      'The latest events of a connector: created leads and rejected events with their errors (integration.manage or integration.read)',
    tag,
    query: LeadSourceEventQuerySchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/lead-sources/:connectorId/events',
    operationId: 'API-LSC-006',
    summary:
      'An ad platform posts a lead (signed per provider; 401 and nothing stored when not verified). Kept once per event id; the lead is created, consent source-declared, and scored',
    tag,
    public: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/public/v1/lead-sources/:connectorId/events',
    operationId: 'API-LSC-007',
    summary:
      'Facebook webhook subscription handshake: answers hub.challenge when hub.verify_token is the connector id',
    tag,
    public: true,
  });
}
