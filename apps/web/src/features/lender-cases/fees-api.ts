// apps/web/src/features/lender-cases/fees-api.ts — owner: Devyani (P4-09).
// The fees a LENDER charged the borrower on this case. Nothing here pays anything: a DSA must not collect, hold or
// route borrower loan money (RBI Digital Lending Directions), so these three calls only record what the bank took.
// Writes carry If-Match, because ops and a lender feed can both touch the same row.
import { ApiError, apiFetch, type ApiRequest } from '../../api/client';

export interface Money {
  amount: string;
  currency: string;
}

export type LenderFeeType = 'IMD' | 'PROCESSING' | 'LOGIN' | 'OTHER';
export type LenderFeeMode = 'CHEQUE' | 'ONLINE' | 'DD' | 'CASH_AT_BANK' | 'OTHER';
export type LenderFeeStatus = 'EXPECTED' | 'PAID' | 'REFUNDED' | 'WAIVED';

export interface LenderFee {
  id: string;
  lenderCaseId: string;
  feeType: LenderFeeType;
  amount: Money;
  mode: LenderFeeMode | null;
  receiptRef: string | null;
  paidOn: string | null;
  status: LenderFeeStatus;
  notes: string | null;
  /** The day the fee was recorded: what overdue is measured from, since a fee has no due date of its own. */
  recordedOn: string;
  /** The server's own judgement, on calendar days. The screen never recomputes it from a clock in another zone. */
  overdue: boolean;
  lockVersion: number;
}

export interface CreateLenderFeeInput {
  feeType: LenderFeeType;
  amount: Money;
  mode?: LenderFeeMode | null;
  receiptRef?: string | null;
  paidOn?: string | null;
  status?: LenderFeeStatus;
  notes?: string | null;
}

export interface UpdateLenderFeeInput {
  feeType?: LenderFeeType;
  amount?: Money;
  mode?: LenderFeeMode | null;
  receiptRef?: string | null;
  paidOn?: string | null;
  status?: LenderFeeStatus;
  notes?: string | null;
}

async function call<T>(
  path: string,
  method: ApiRequest['method'],
  body?: unknown,
  ifMatch?: number,
): Promise<T> {
  try {
    return await apiFetch<T>(path, { method, body, version: ifMatch });
  } catch (err) {
    if (err instanceof ApiError) throw Object.assign(err, { status: err.httpStatus });
    throw err;
  }
}

export const feesApi = {
  list: (caseId: string) => call<{ data: LenderFee[] }>(`/v1/lender-cases/${caseId}/fees`, 'GET'),

  add: (caseId: string, input: CreateLenderFeeInput) =>
    call<LenderFee>(`/v1/lender-cases/${caseId}/fees`, 'POST', input),

  // Nested under the case: a fee id on its own would let somebody probe for fees on cases they cannot see.
  update: (caseId: string, feeId: string, input: UpdateLenderFeeInput, ifMatch: number) =>
    call<LenderFee>(`/v1/lender-cases/${caseId}/fees/${feeId}`, 'PATCH', input, ifMatch),
};
