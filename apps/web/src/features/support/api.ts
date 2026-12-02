// P4-12 support desk data (owner: Dipanshu). One query key per list; every change refreshes both lists so the reporter's view and the
// queue agree.
import type { SupportPriority, SupportSlaSettings, SupportTicket, SupportTicketStatus } from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiRequest } from '../../api/client';

export const TICKETS = '/v1/support-tickets';
const SLA = `${TICKETS}/sla-settings`;

interface Page {
  data: SupportTicket[];
  meta: { nextCursor: string | null; limit: number };
}

export interface QueueFilters {
  status?: SupportTicketStatus | '';
  priority?: SupportPriority | '';
  breached?: boolean;
  mine?: boolean;
}

export function useTickets(filters: QueueFilters, enabled = true) {
  const query: Record<string, string> = { limit: '200' };
  if (filters.status) query.status = filters.status;
  if (filters.priority) query.priority = filters.priority;
  if (filters.breached) query.breached = 'true';
  if (filters.mine) query.mine = 'true';
  return useQuery({
    queryKey: [TICKETS, query],
    queryFn: () => apiFetch<Page>(TICKETS, { query }),
    enabled,
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: [TICKETS] });
}

export function useReportProblem() {
  const refresh = useRefresh();
  return useMutation({
    meta: { successMessage: 'Problem reported. The support desk will pick it up.' },
    mutationFn: (body: Record<string, unknown>) => apiFetch<SupportTicket>(TICKETS, { method: 'POST', body }),
    onSuccess: refresh,
  });
}

export function useMoveTicket() {
  const refresh = useRefresh();
  return useMutation({
    meta: { successMessage: 'Ticket updated.' },
    mutationFn: (v: { ticket: SupportTicket; toStatus: SupportTicketStatus; rootCause?: string }) =>
      apiFetch<SupportTicket>(`${TICKETS}/${encodeURIComponent(v.ticket.id)}/transitions`, {
        method: 'POST',
        version: v.ticket.version,
        body: { toStatus: v.toStatus, ...(v.rootCause ? { rootCause: v.rootCause.trim() } : {}) },
      }),
    onSuccess: refresh,
  });
}

export function usePatchTicket() {
  const refresh = useRefresh();
  return useMutation({
    meta: { successMessage: 'Ticket updated.' },
    mutationFn: (v: {
      ticket: SupportTicket;
      body: { priority?: SupportPriority; assigneeId?: string | null };
    }) =>
      apiFetch<SupportTicket>(`${TICKETS}/${encodeURIComponent(v.ticket.id)}`, {
        method: 'PATCH',
        version: v.ticket.version,
        body: v.body,
      }),
    onSuccess: refresh,
  });
}

export function useSlaSettings(enabled = true) {
  return useQuery({
    queryKey: [SLA],
    queryFn: () => apiRequest<SupportSlaSettings>(SLA),
    enabled,
  });
}

export function useSaveSla() {
  const qc = useQueryClient();
  return useMutation({
    meta: { successMessage: 'SLA hours saved.' },
    mutationFn: (v: { etag?: string; hours: SupportSlaSettings['hours'] }) =>
      apiRequest<SupportSlaSettings>(SLA, { method: 'PUT', ifMatch: v.etag, body: { hours: v.hours } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [SLA] }),
  });
}
