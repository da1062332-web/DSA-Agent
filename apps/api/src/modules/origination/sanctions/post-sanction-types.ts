// apps/api/src/modules/origination/sanctions/post-sanction-types.ts — owner: Devyani (MOD-SND, P4-10).
// Row shapes for migration 0144 and the mapping to the API's shapes.
//
// due_date, accepted_on and met dates are calendar days. The driver returns a `date` column as a Date at LOCAL
// midnight, so every one of them crosses this boundary through dateToDateOnly / dateOnlyToDate from @dsa/contracts,
// never toISOString().slice(0, 10) — that reports the previous day everywhere ahead of UTC.
import {
  dateToDateOnly,
  isOverdue,
  todayDateOnly,
  type OtcPddItemResponse,
  type SanctionConditionResponse,
  type SanctionOfferResponse,
} from '@dsa/contracts';

export interface SanctionConditionRow {
  id: string;
  tenant_id: string;
  sanction_id: string;
  text: string;
  status: 'OPEN' | 'MET' | 'WAIVED';
  owner_user_id: string | null;
  due_date: Date | null;
  met_at: Date | null;
  met_by: string | null;
  source: 'MANUAL' | 'LETTER' | 'FEED';
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

export interface OtcPddItemRow {
  id: string;
  tenant_id: string;
  sanction_id: string;
  kind: 'OTC' | 'PDD';
  description: string;
  status: 'PENDING' | 'RECEIVED' | 'WAIVED';
  due_date: Date | null;
  document_id: string | null;
  received_at: Date | null;
  received_by: string | null;
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

export interface SanctionOfferRow {
  id: string;
  tenant_id: string;
  sanction_id: string;
  final_amount: string | null;
  final_tenure_months: number | null;
  final_rate_value: string | null;
  final_rate_type: 'FIXED' | 'FLOATING' | null;
  emi_amount: string | null;
  processing_fee: string | null;
  accepted_on: Date | null;
  notes: string | null;
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

const day = (value: Date | null): string | null => (value === null ? null : dateToDateOnly(value));
const money = (amount: string | null) => (amount === null ? null : { amount, currency: 'INR' as const });

/** `on` is passed in so a list renders against one day, not against a clock that moves mid-render. */
export function toConditionResponse(
  row: SanctionConditionRow,
  on: string = todayDateOnly(),
): SanctionConditionResponse {
  const dueDate = day(row.due_date);
  return {
    id: row.id as SanctionConditionResponse['id'],
    sanctionId: row.sanction_id as SanctionConditionResponse['sanctionId'],
    text: row.text,
    status: row.status,
    ownerUserId: row.owner_user_id as SanctionConditionResponse['ownerUserId'],
    dueDate,
    // Derived, never stored: a flag would be wrong for as long as the sweep had not run.
    overdue: row.status === 'OPEN' && dueDate !== null && isOverdue(dueDate, on),
    metAt: row.met_at === null ? null : row.met_at.toISOString(),
    metBy: row.met_by,
    source: row.source,
    lockVersion: row.lock_version,
  };
}

export function toOtcPddItemResponse(row: OtcPddItemRow, on: string = todayDateOnly()): OtcPddItemResponse {
  const dueDate = day(row.due_date);
  return {
    id: row.id as OtcPddItemResponse['id'],
    sanctionId: row.sanction_id as OtcPddItemResponse['sanctionId'],
    kind: row.kind,
    description: row.description,
    status: row.status,
    dueDate,
    overdue: row.status === 'PENDING' && dueDate !== null && isOverdue(dueDate, on),
    documentId: row.document_id as OtcPddItemResponse['documentId'],
    receivedAt: row.received_at === null ? null : row.received_at.toISOString(),
    receivedBy: row.received_by,
    lockVersion: row.lock_version,
  };
}

export function toOfferResponse(row: SanctionOfferRow): SanctionOfferResponse {
  return {
    id: row.id as SanctionOfferResponse['id'],
    sanctionId: row.sanction_id as SanctionOfferResponse['sanctionId'],
    finalAmount: money(row.final_amount),
    finalTenureMonths: row.final_tenure_months,
    finalRateValue: row.final_rate_value === null ? null : Number(row.final_rate_value),
    finalRateType: row.final_rate_type,
    emiAmount: money(row.emi_amount),
    processingFee: money(row.processing_fee),
    acceptedOn: day(row.accepted_on),
    notes: row.notes,
    lockVersion: row.lock_version,
  };
}
