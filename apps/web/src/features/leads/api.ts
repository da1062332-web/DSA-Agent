import type {
  DuplicateReviewResource,
  EnquiryOutcome,
  LeadEnquiryHistoryEntry,
  ReasonMaster,
  ReasonType,
} from '@dsa/contracts';
import { ApiError as SharedApiError, apiRequest, newIdempotencyKey, type ApiRequest } from '../../api/client';
import type {
  ConversionResponse,
  CreateLeadPayload,
  LeadAssignment,
  LeadListResponse,
  LeadResource,
  UpdateLeadPayload,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus: number,
    public readonly details: unknown[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// Goes through the shared client (api/client.ts): the Supabase session token, no-store, the step-up (TOTP) dialog and the
// error envelope. Errors are re-thrown as this feature's ApiError so the screens keep their handling.
async function request<T>(
  path: string,
  options: RequestInit & { ifMatch?: string; idempotencyKey?: string } = {},
): Promise<{ data: T; etag?: string }> {
  try {
    return await apiRequest<T>(path, {
      method: (options.method ?? 'GET') as ApiRequest['method'],
      body: typeof options.body === 'string' ? options.body : undefined,
      ifMatch: options.ifMatch,
      idempotencyKey: options.idempotencyKey,
    });
  } catch (err) {
    if (err instanceof SharedApiError) {
      throw new ApiError(err.code, err.message, err.httpStatus, err.details);
    }
    throw err;
  }
}

export async function fetchLeads(params: {
  state?: string;
  ownerUserId?: string;
  cursor?: string;
  limit?: number;
  /** P4-02: '-score' lists the best leads first. */
  sort?: '-createdAt' | '-score';
}): Promise<LeadListResponse> {
  const query = new URLSearchParams();
  if (params.state) query.set('filter[state]', params.state);
  if (params.sort) query.set('sort', params.sort);
  if (params.ownerUserId) query.set('filter[ownerUserId]', params.ownerUserId);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.limit) query.set('limit', params.limit.toString());

  const queryString = query.toString() ? `?${query.toString()}` : '';
  const res = await request<LeadListResponse>(`/v1/leads${queryString}`, { method: 'GET' });
  return res.data;
}

export async function fetchLeadById(id: string): Promise<{ lead: LeadResource; etag: string }> {
  const res = await request<LeadResource>(`/v1/leads/${id}`, { method: 'GET' });
  return { lead: res.data, etag: res.etag || `"${res.data.lockVersion}"` };
}

export async function createLead(
  payload: CreateLeadPayload,
  idempotencyKey = `idem_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
): Promise<{ lead: LeadResource; etag: string }> {
  const res = await request<LeadResource>('/v1/leads', {
    method: 'POST',
    body: JSON.stringify(payload),
    idempotencyKey,
  });
  return { lead: res.data, etag: res.etag || `"${res.data.lockVersion}"` };
}

export async function transitionLead(
  id: string,
  transition: {
    transitionCode: string;
    reasonCode?: string;
    qualApplicantType?: string;
    qualMonthlyIncome?: string;
    qualRequestedAmount?: { amount: string; currency: string };
    disqualificationReason?: string;
    /** P4-01: T-LEAD-05 with a reason from the tenant's lists (disqualificationReason is then derived by the API). */
    reasonId?: string;
    qualification?: {
      applicantType: string;
      requestedAmount: { amount: string; currency: string };
      tenureMonths?: number | null;
      purposeCode?: string | null;
      /** TC-WF3-003: the applicant's monthly income in INR; carried to the customer profile at conversion. */
      monthlyIncome?: number | null;
    };
  },
  ifMatch: string,
  idempotencyKey = `trans_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
): Promise<{ lead: LeadResource; etag: string }> {
  const bodyPayload: Record<string, unknown> = {
    transitionCode: transition.transitionCode,
    reasonCode: transition.reasonCode || undefined,
    disqualificationReason: transition.disqualificationReason || undefined,
    reasonId: transition.reasonId || undefined,
  };

  if (transition.transitionCode === 'T-LEAD-04') {
    const applicantType = transition.qualification?.applicantType || transition.qualApplicantType;
    let reqAmount = transition.qualification?.requestedAmount || transition.qualRequestedAmount;
    if (reqAmount && typeof reqAmount.amount === 'string' && reqAmount.amount.trim()) {
      const amt = reqAmount.amount.trim();
      reqAmount = {
        amount: /^\d+$/.test(amt) ? `${amt}.00` : /^\d+\.\d$/.test(amt) ? `${amt}0` : amt,
        currency: reqAmount.currency || 'INR',
      };
    } else {
      reqAmount = undefined;
    }
    if (applicantType || reqAmount) {
      bodyPayload.qualification = {
        applicantType,
        requestedAmount: reqAmount,
        ...(transition.qualification?.tenureMonths
          ? { tenureMonths: transition.qualification.tenureMonths }
          : {}),
        ...(transition.qualification?.monthlyIncome !== undefined &&
        transition.qualification?.monthlyIncome !== null
          ? { monthlyIncome: transition.qualification.monthlyIncome }
          : {}),
      };
    }
  }

  const res = await request<LeadResource>(`/v1/leads/${id}/transitions`, {
    method: 'POST',
    body: JSON.stringify(bodyPayload),
    ifMatch,
    idempotencyKey,
  });
  return { lead: res.data, etag: res.etag || `"${res.data.lockVersion}"` };
}

export async function assignLead(
  id: string,
  assignment: { toUserId?: string; toQueueId?: string; reasonCode: string; transferOpenTasks?: boolean },
  ifMatch: string,
  idempotencyKey = `asg_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
): Promise<{ lead: LeadResource; etag: string }> {
  const res = await request<LeadResource>(`/v1/leads/${id}/assignments`, {
    method: 'POST',
    body: JSON.stringify(assignment),
    ifMatch,
    idempotencyKey,
  });
  return { lead: res.data, etag: res.etag || `"${res.data.lockVersion}"` };
}

export async function fetchLeadAssignments(leadId: string): Promise<LeadAssignment[]> {
  const res = await request<{ data: LeadAssignment[] }>(`/v1/leads/${leadId}/assignments`, {
    method: 'GET',
  });
  return res.data.data;
}

export async function convertLead(
  id: string,
  ifMatch: string,
  idempotencyKey = `conv_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
): Promise<ConversionResponse> {
  const res = await request<ConversionResponse>(`/v1/leads/${id}/conversion`, {
    method: 'POST',
    body: JSON.stringify({}),
    ifMatch,
    idempotencyKey,
  });
  return res.data;
}

/** API-LEAD-014: back to the state the lead was archived from (lead.archive). */
export async function restoreLead(id: string, reason: string, ifMatch: string): Promise<LeadResource> {
  const res = await request<LeadResource>(`/v1/leads/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
    ifMatch,
    idempotencyKey: newIdempotencyKey(),
  });
  return res.data;
}

/** API-LEAD-012: re-run the routing decision (DK-lead.assignment) for an open lead (lead.assign). */
export async function rerouteLead(id: string, ifMatch: string): Promise<LeadResource> {
  const res = await request<LeadResource>(`/v1/leads/${id}/reroute`, {
    method: 'POST',
    body: JSON.stringify({}),
    ifMatch,
    idempotencyKey: newIdempotencyKey(),
  });
  return res.data;
}

/** A duplicate review (API-LEAD-008): a lead pair, or since P4-03 a customer pair, with why it was flagged. */
export type DuplicateReview = DuplicateReviewResource;

/** API-LEAD-008: the duplicate review queue (lead.merge). */
export async function fetchDuplicateReviews(
  status: DuplicateReview['status'],
  cursor?: string,
): Promise<{ data: DuplicateReview[]; meta: { nextCursor: string | null; limit: number } }> {
  const q = new URLSearchParams({ status, limit: '50' });
  if (cursor) q.set('cursor', cursor);
  return (
    await request<{ data: DuplicateReview[]; meta: { nextCursor: string | null; limit: number } }>(
      `/v1/duplicate-reviews?${q.toString()}`,
    )
  ).data;
}

/** API-LEAD-009: merge (the survivor stays, the other lead becomes MERGED) or dismiss a lead pair; confirm (the same person, both
 * kept, never merged) or dismiss a customer pair (lead.merge). */
export async function resolveDuplicateReview(
  id: string,
  body: { action: 'MERGE' | 'DISMISS' | 'CONFIRM'; survivorId?: string; reason: string },
  idempotencyKey: string,
): Promise<DuplicateReview> {
  return (
    await request<DuplicateReview>(`/v1/duplicate-reviews/${encodeURIComponent(id)}/resolution`, {
      method: 'POST',
      body: JSON.stringify(body),
      idempotencyKey,
    })
  ).data;
}

/** P3-01 API-LEAD-015 response: the lead plus what the call outcome created. */
export type CallOutcomeResponse = LeadResource & {
  callOutcome: {
    activityId: string;
    outcomeCode: string;
    callbackTaskId: string | null;
    callbackDueAt: string | null;
  };
};

/** P3-01 API-LEAD-015: log a call outcome (CALL activity, attempt count, callback reminder task) (lead.update). */
export async function logCallOutcome(
  id: string,
  body: {
    outcomeCode: string;
    note?: string;
    reason?: string;
    /** P4-01: required with NOT_INTERESTED, a reason from the "Not interested" list. */
    reasonId?: string;
    callbackAt?: string;
    durationSeconds?: number;
  },
  ifMatch: string,
  idempotencyKey: string,
): Promise<CallOutcomeResponse> {
  return (
    await request<CallOutcomeResponse>(`/v1/leads/${encodeURIComponent(id)}/call-outcomes`, {
      method: 'POST',
      body: JSON.stringify(body),
      ifMatch,
      idempotencyKey,
    })
  ).data;
}

export type HandoverResponse = LeadResource & {
  handover: { toUserId: string; taskId: string; taskDueAt: string; cancelledTaskIds?: string[] };
};

/** P3-01 API-LEAD-016: hand the lead to a relationship manager of its branch, with one follow-up task (lead.update). */
export async function handoverLead(
  id: string,
  body: { toUserId?: string; note?: string },
  ifMatch: string,
  idempotencyKey: string,
): Promise<HandoverResponse> {
  return (
    await request<HandoverResponse>(`/v1/leads/${encodeURIComponent(id)}/handover`, {
      method: 'POST',
      body: JSON.stringify(body),
      ifMatch,
      idempotencyKey,
    })
  ).data;
}

export interface LeadPhone {
  leadId: string;
  /** E.164, e.g. +919876530104. Shown only on screen for the call; never cached. */
  mobile: string;
  telUri: string;
  revealedAt: string;
}

/** P3-01 API-LEAD-017: the full number of an open lead, for the person about to dial it (lead.update; audited). */
export async function revealLeadPhone(id: string): Promise<LeadPhone> {
  return (
    await request<LeadPhone>(`/v1/leads/${encodeURIComponent(id)}/phone-reveal`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
  ).data;
}

/** P4-01 API-RSN-001: the tenant's reason lists (retired ones too, so old leads still show their reason). */
export async function fetchReasonMasters(
  params: { type?: ReasonType; includeRetired?: boolean } = {},
): Promise<ReasonMaster[]> {
  const query = new URLSearchParams();
  if (params.type) query.set('type', params.type);
  if (params.includeRetired) query.set('includeRetired', 'true');
  const qs = query.toString() ? `?${query.toString()}` : '';
  return (await request<{ data: ReasonMaster[] }>(`/v1/reason-masters${qs}`)).data.data;
}

/** P4-01 API-LEAD-004: record the enquiry outcome on a lead (lead.update), with its reason or follow-up time. */
export async function updateLeadEnquiry(
  id: string,
  body: { enquiryOutcome: EnquiryOutcome; reasonId?: string; nextFollowUpAt?: string; enquiryNote?: string },
  ifMatch: string,
): Promise<{ lead: LeadResource; etag: string }> {
  const res = await request<LeadResource>(`/v1/leads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
    ifMatch,
  });
  return { lead: res.data, etag: res.etag || `"${res.data.lockVersion}"` };
}

/** API-LEAD-004: correct a saved lead's details (lead.update). */
export async function updateLeadDetails(
  id: string,
  body: UpdateLeadPayload,
  ifMatch: string,
): Promise<{ lead: LeadResource; etag: string }> {
  const res = await request<LeadResource>(`/v1/leads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
    ifMatch,
  });
  return { lead: res.data, etag: res.etag || `"${res.data.lockVersion}"` };
}

/** P4-01 API-LEAD-018: the lead's follow-up thread, newest first (lead.read). */
export async function fetchEnquiryHistory(id: string): Promise<LeadEnquiryHistoryEntry[]> {
  return (
    await request<{ data: LeadEnquiryHistoryEntry[] }>(`/v1/leads/${encodeURIComponent(id)}/enquiry-history`)
  ).data.data;
}
