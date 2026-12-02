// OpenAPI registration for P4-12 internal support desk (owner: Dipanshu).
import {
  SupportSlaSettingsSchema,
  SupportTicketCreateSchema,
  SupportTicketListQuerySchema,
  SupportTicketListSchema,
  SupportTicketPatchSchema,
  SupportTicketSchema,
  SupportTicketTransitionSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { registerOperation } from '../../http/openapi-op';

export function registerPaths(registry: OpenAPIRegistry): void {
  const tag = 'Support desk';
  registerOperation(registry, {
    method: 'get',
    path: '/v1/support-tickets',
    operationId: 'API-SUP-001',
    summary:
      'The support queue, most urgent first (support_ticket.manage; filters status, priority, assigneeId, breached, mine). Without manage: your own tickets, newest first (support_ticket.create)',
    tag,
    query: SupportTicketListQuerySchema,
    response: SupportTicketListSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/support-tickets',
    operationId: 'API-SUP-002',
    summary:
      'Report a problem against a record and its stage (support_ticket.create). The record must exist (404); the due time follows the priority (P1 4 h, P2 1 day, P3 3 days unless the tenant set its own); no PAN, Aadhaar or account numbers in the text (422)',
    tag,
    body: SupportTicketCreateSchema,
    response: SupportTicketSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/support-tickets/sla-settings',
    operationId: 'API-SUP-006',
    summary:
      'SLA hours per priority, the defaults filled in (support_ticket.manage); ETag is the settings version',
    tag,
    response: SupportSlaSettingsSchema,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/support-tickets/sla-settings',
    operationId: 'API-SUP-007',
    summary:
      'Set the SLA hours per priority, 1 to 720 each (support_ticket.manage); applies to new and re-prioritised tickets',
    tag,
    body: SupportSlaSettingsSchema,
    response: SupportSlaSettingsSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/support-tickets/:id',
    operationId: 'API-SUP-003',
    summary: 'One ticket: its reporter, or support_ticket.manage; anyone else gets 404',
    tag,
    response: SupportTicketSchema,
  });
  registerOperation(registry, {
    method: 'patch',
    path: '/v1/support-tickets/:id',
    operationId: 'API-SUP-004',
    summary:
      'Reprioritise (moves the due time), assign or reclassify a ticket (support_ticket.manage; the reporter without it gets 403)',
    tag,
    body: SupportTicketPatchSchema,
    response: SupportTicketSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/support-tickets/:id/transitions',
    operationId: 'API-SUP-005',
    summary:
      'Move a ticket: OPEN → IN_PROGRESS → RESOLVED → CLOSED, RESOLVED → IN_PROGRESS reopens (support_ticket.manage). Resolving needs a root cause (422); the reporter is notified',
    tag,
    body: SupportTicketTransitionSchema,
    response: SupportTicketSchema,
    idempotent: true,
    ifMatch: true,
  });
}
