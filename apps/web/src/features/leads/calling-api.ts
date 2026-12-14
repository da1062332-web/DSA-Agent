// Calling-list API calls (API-CALL-001..008; owner: Bhushan).
import type {
  AssignCallingEntriesInput,
  AssignCallingEntriesResult,
  CallingAssignee,
  CallingEntry,
  CallingList,
  CallingOutcomeInput,
  CallingOutcomeResult,
  CallingPhone,
  CreateCallingListInput,
  CreatedCallingList,
} from '@dsa/contracts';
import { apiFetch } from '../../api/client';

interface Page<T> {
  data: T[];
  meta: { nextCursor: string | null; limit: number };
}

const entryPath = (id: string) => `/v1/calling-list-entries/${encodeURIComponent(id)}`;
const listPath = (id: string) => `/v1/calling-lists/${encodeURIComponent(id)}`;

export const fetchCallingLists = (cursor?: string) =>
  apiFetch<Page<CallingList>>('/v1/calling-lists', { query: { limit: 50, cursor } });

export const fetchListEntries = (listId: string, cursor?: string) =>
  apiFetch<Page<CallingEntry>>(`${listPath(listId)}/entries`, { query: { limit: 100, cursor } });

export const fetchAssignees = () => apiFetch<{ data: CallingAssignee[] }>('/v1/calling-list-assignees');

export const uploadCallingList = (body: CreateCallingListInput, idempotencyKey: string) =>
  apiFetch<CreatedCallingList>('/v1/calling-lists', { method: 'POST', body, idempotencyKey });

export const assignCallingEntries = (
  listId: string,
  body: AssignCallingEntriesInput,
  idempotencyKey: string,
) =>
  apiFetch<AssignCallingEntriesResult>(`${listPath(listId)}/assignments`, {
    method: 'POST',
    body,
    idempotencyKey,
  });

export const fetchMyEntries = (view: 'OPEN' | 'DONE') =>
  apiFetch<Page<CallingEntry>>('/v1/calling-list-entries', { query: { view, limit: 200 } });

export const revealEntryPhone = (id: string) =>
  apiFetch<CallingPhone>(`${entryPath(id)}/phone-reveal`, { method: 'POST', body: {} });

export const recordCallingOutcome = (
  entry: { id: string; lockVersion: number },
  body: CallingOutcomeInput,
  idempotencyKey: string,
) =>
  apiFetch<CallingOutcomeResult>(`${entryPath(entry.id)}/outcomes`, {
    method: 'POST',
    body,
    version: entry.lockVersion,
    idempotencyKey,
  });
