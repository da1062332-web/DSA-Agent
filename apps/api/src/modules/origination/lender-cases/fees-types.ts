// apps/api/src/modules/origination/lender-cases/fees-types.ts — owner: Devyani (MOD-LNC, P4-09).
// Row shape for migration 0143 and the mapping to the API's shape.
//
// paid_on is a calendar day. The driver returns a `date` column as a Date at LOCAL midnight, so it crosses this
// boundary through dateToDateOnly / dateOnlyToDate from @dsa/contracts, never toISOString().slice(0, 10) — that
// reports the previous day everywhere ahead of UTC, which is the bug P2-01 shipped and P4-10 fixed for good.
import {
  LENDER_FEE_REMINDER_AFTER_DAYS,
  dateOnlyToDate,
  dateToDateOnly,
  isOverdue,
  todayDateOnly,
  type LenderFeeMode,
  type LenderFeeResponse,
  type LenderFeeStatus,
  type LenderFeeType,
} from '@dsa/contracts';

export interface LenderFeeRow {
  id: string;
  tenant_id: string;
  lender_case_id: string;
  fee_type: LenderFeeType;
  /** numeric(18,2) comes back from the driver as a string, which is also how Contracts §5 sends money. */
  amount: string;
  mode: LenderFeeMode | null;
  receipt_ref: string | null;
  paid_on: Date | null;
  status: LenderFeeStatus;
  notes: string | null;
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

/**
 * The first day an expected fee is chased: the day it was recorded plus the reminder window.
 *
 * Built with setDate rather than by adding milliseconds, so a month or year boundary is crossed correctly and a
 * zone with daylight saving cannot land the result at 23:00 on the day before.
 */
export function chaseFromDay(recordedOn: string): string {
  const day = dateOnlyToDate(recordedOn);
  day.setDate(day.getDate() + LENDER_FEE_REMINDER_AFTER_DAYS);
  return dateToDateOnly(day);
}

/**
 * `on` is passed in so a whole list is judged against one day rather than against a clock that moves mid-render.
 *
 * A fee has no due date of its own — the lender says what is owed, rarely by when — so overdue is measured from the
 * day the DSA recorded it. Derived here and never stored: a flag would be wrong for as long as the sweep had not run.
 */
export function toLenderFeeResponse(row: LenderFeeRow, on: string = todayDateOnly()): LenderFeeResponse {
  const recordedOn = dateToDateOnly(row.created_at);
  return {
    id: row.id as LenderFeeResponse['id'],
    lenderCaseId: row.lender_case_id as LenderFeeResponse['lenderCaseId'],
    feeType: row.fee_type,
    amount: { amount: row.amount, currency: 'INR' },
    mode: row.mode,
    receiptRef: row.receipt_ref,
    paidOn: row.paid_on === null ? null : dateToDateOnly(row.paid_on),
    status: row.status,
    notes: row.notes,
    recordedOn,
    overdue: row.status === 'EXPECTED' && isOverdue(chaseFromDay(recordedOn), on),
    lockVersion: row.lock_version,
  };
}
