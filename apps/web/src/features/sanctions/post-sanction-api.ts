// apps/web/src/features/sanctions/post-sanction-api.ts — owner: Devyani (P4-10).
// Everything tracked between the sanction letter and disbursal. Writes carry If-Match, because every one of these
// rows is edited by more than one person: ops adds the condition, the bank's feed may close it.
import { ApiError, apiFetch, type ApiRequest } from '../../api/client';

export interface PostSanctionState {
  sanctionId: string;
  mandateStatus: 'NOT_STARTED' | 'INITIATED' | 'REGISTERED' | 'FAILED' | 'NOT_REQUIRED';
  mandateReference: string | null;
  esignStatus: 'NOT_STARTED' | 'SENT' | 'SIGNED' | 'DECLINED' | 'NOT_REQUIRED';
  esignCompletedAt: string | null;
  lockVersion: number;
}

export interface SanctionCondition {
  id: string;
  sanctionId: string;
  text: string;
  status: 'OPEN' | 'MET' | 'WAIVED';
  ownerUserId: string | null;
  dueDate: string | null;
  overdue: boolean;
  metAt: string | null;
  metBy: string | null;
  source: 'MANUAL' | 'LETTER' | 'FEED';
  lockVersion: number;
}

export interface OtcPddItem {
  id: string;
  sanctionId: string;
  kind: 'OTC' | 'PDD';
  description: string;
  status: 'PENDING' | 'RECEIVED' | 'WAIVED';
  dueDate: string | null;
  overdue: boolean;
  documentId: string | null;
  receivedAt: string | null;
  receivedBy: string | null;
  lockVersion: number;
}

export interface Money {
  amount: string;
  currency: string;
}

export interface SanctionOffer {
  id: string;
  sanctionId: string;
  finalAmount: Money | null;
  finalTenureMonths: number | null;
  finalRateValue: number | null;
  finalRateType: 'FIXED' | 'FLOATING' | null;
  emiAmount: Money | null;
  processingFee: Money | null;
  acceptedOn: string | null;
  notes: string | null;
  lockVersion: number;
}

export interface PostSanctionTabData {
  state: PostSanctionState;
  offer: SanctionOffer | null;
  conditions: SanctionCondition[];
  items: OtcPddItem[];
}

async function call<T>(
  path: string,
  method: ApiRequest['method'],
  body?: unknown,
  ifMatch?: number,
): Promise<T> {
  try {
    return await apiFetch<T>(path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: ifMatch === undefined ? undefined : { 'If-Match': `"${ifMatch}"` },
    });
  } catch (err) {
    if (err instanceof ApiError) throw Object.assign(err, { status: err.httpStatus });
    throw err;
  }
}

export const postSanctionApi = {
  get: (sanctionId: string) => call<PostSanctionTabData>(`/v1/sanctions/${sanctionId}/post-sanction`, 'GET'),

  addCondition: (sanctionId: string, input: { text: string; dueDate?: string | null }) =>
    call<SanctionCondition>(`/v1/sanctions/${sanctionId}/conditions`, 'POST', { ...input, source: 'MANUAL' }),

  updateCondition: (
    conditionId: string,
    input: { status?: SanctionCondition['status']; dueDate?: string | null; text?: string },
    ifMatch: number,
  ) => call<SanctionCondition>(`/v1/conditions/${conditionId}`, 'PATCH', input, ifMatch),

  addItem: (
    sanctionId: string,
    input: { kind: 'OTC' | 'PDD'; description: string; dueDate?: string | null },
  ) => call<OtcPddItem>(`/v1/sanctions/${sanctionId}/pdd-items`, 'POST', input),

  updateItem: (
    itemId: string,
    input: { status?: OtcPddItem['status']; dueDate?: string | null; description?: string },
    ifMatch: number,
  ) => call<OtcPddItem>(`/v1/pdd-items/${itemId}`, 'PATCH', input, ifMatch),

  updateState: (
    sanctionId: string,
    input: {
      mandateStatus?: PostSanctionState['mandateStatus'];
      mandateReference?: string | null;
      esignStatus?: PostSanctionState['esignStatus'];
    },
    ifMatch: number,
  ) => call<PostSanctionState>(`/v1/sanctions/${sanctionId}/post-sanction`, 'PATCH', input, ifMatch),
};
