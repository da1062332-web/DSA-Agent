// Telephony dialler (task P4-14, owner: Bhushan). Every call goes through the shared client (token, error envelope, Idempotency-Key on
// POST, If-Match from `version`). Numbers come back masked; the full number of an agent is only ever sent, never read.
import type {
  AgentNumberDto,
  MyAgentNumberDto,
  RecordingLinkDto,
  TelephonyCallDto,
  TelephonyCallStatus,
} from '@dsa/contracts';
import { TERMINAL_CALL_STATUSES } from '@dsa/contracts';
import { apiFetch } from '../../api/client';
import { readConfig } from '../../config';

export type CallSubjectType = 'LEAD' | 'CUSTOMER';

/** API-TEL-001: ring the agent's phone, then bridge the customer. One key per click, so a double click places one call. */
export const startCall = (subjectType: CallSubjectType, subjectId: string, idempotencyKey: string) =>
  apiFetch<TelephonyCallDto>('/v1/telephony/calls', {
    method: 'POST',
    body: { subjectType, subjectId },
    idempotencyKey,
  });

/** API-TEL-005: the live status, polled while the call is open. */
export const getCall = (id: string) =>
  apiFetch<TelephonyCallDto>(`/v1/telephony/calls/${encodeURIComponent(id)}`);

/** API-TEL-004: the subject's call log, newest first. */
export const listCalls = (subjectType: CallSubjectType, subjectId: string) =>
  apiFetch<{ data: TelephonyCallDto[] }>(
    `/v1/telephony/calls?subjectType=${subjectType}&subjectId=${encodeURIComponent(subjectId)}`,
  );

/** API-TEL-003: a five-minute link to the recording. Each link is audited. */
export const recordingLink = (id: string) =>
  apiFetch<RecordingLinkDto>(`/v1/telephony/calls/${encodeURIComponent(id)}/recording-link`);

/** API-TEL-008: the caller's own phone, masked. */
export const myAgentNumber = () => apiFetch<MyAgentNumberDto>('/v1/telephony/agent-numbers/me');

/** API-TEL-006 */
export const listAgentNumbers = () => apiFetch<{ data: AgentNumberDto[] }>('/v1/telephony/agent-numbers');

/** API-TEL-007: version 0 creates the mapping; an existing one is changed at its lock version. */
export const putAgentNumber = (
  userId: string,
  phoneNumber: string,
  status: 'ACTIVE' | 'INACTIVE',
  version: number,
) =>
  apiFetch<AgentNumberDto>(`/v1/telephony/agent-numbers/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    body: { phoneNumber, status },
    version,
  });

/** The recording link is a path under /public/v1 on the API; it opens without the session, while it is valid. */
export function recordingHref(link: Pick<RecordingLinkDto, 'url'>): string {
  const cfg = readConfig();
  const base = cfg.success ? cfg.data.VITE_API_BASE_URL.replace(/\/$/, '') : '';
  return `${base}${link.url}`;
}

export const isCallOpen = (status: TelephonyCallStatus) =>
  !(TERMINAL_CALL_STATUSES as readonly string[]).includes(status);

export const CALL_STATUS_LABELS: Record<TelephonyCallStatus, string> = {
  INITIATED: 'Ringing your phone',
  RINGING: 'Ringing',
  IN_PROGRESS: 'Connected',
  COMPLETED: 'Completed',
  NO_ANSWER: 'No answer',
  BUSY: 'Busy',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

export const DIRECTION_LABELS: Record<TelephonyCallDto['direction'], string> = {
  OUTBOUND: 'Outgoing',
  INBOUND: 'Incoming',
  MISSED: 'Missed call',
};

/** "2m 05s"; "0s" for a call that never connected. */
export function durationLabel(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return '0s';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

/** Local check before PUT: an Indian mobile may be typed with spaces or without +91; the server takes E.164 only. */
export function toE164(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  return null;
}
