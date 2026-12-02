// apps/api/src/modules/crm/leads/reasons.ts — owner: Bhushan (task P4-01 of the multi-lender plan; migration 0113).
// Picking a reason for a lead, used by the lead update (API-LEAD-004), the disqualify transition (T-LEAD-05) and the call outcome
// (API-LEAD-015). A reason must be this tenant's, of a list the action allows, and active: a retired reason stays on the leads that
// already carry it, but a new pick of it is refused with 422.
import {
  AppError,
  REASON_TYPE_LABELS,
  type LeadEnquiryHistoryEntry,
  type ReasonType,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import type { LeadEnquiryHistoryView, LeadRepository, ReasonRow } from './repository';

/**
 * The reason `reasonId` names, checked for this action. `current` is the reason the lead already carries: sending it again is not
 * a new pick, so a reason retired since is accepted unchanged.
 */
export async function pickReason(
  repo: LeadRepository,
  tx: Tx,
  ctx: RequestContext,
  reasonId: string,
  allowed: readonly ReasonType[],
  field = 'reasonId',
  current: string | null = null,
): Promise<ReasonRow> {
  const reason = await repo.findReasonById(tx, ctx.principal.tenantId, reasonId);
  if (!reason) {
    throw AppError.of('VALIDATION_ERROR', 'That reason is not in your reason lists.', [
      { field, issue: 'UNKNOWN' },
    ]);
  }
  if (!(allowed as readonly string[]).includes(reason.reason_type)) {
    const lists = allowed.map((t) => `"${REASON_TYPE_LABELS[t]}"`).join(' or ');
    throw AppError.of('VALIDATION_ERROR', `Choose a reason from the ${lists} list.`, [
      { field, issue: 'WRONG_REASON_TYPE', meta: { reasonType: reason.reason_type } },
    ]);
  }
  if (!reason.active && reason.id !== current) {
    throw AppError.of('VALIDATION_ERROR', `The reason "${reason.label}" is retired. Choose another.`, [
      { field, issue: 'RETIRED' },
    ]);
  }
  return reason;
}

export function toEnquiryHistoryEntry(row: LeadEnquiryHistoryView): LeadEnquiryHistoryEntry {
  return {
    id: row.id,
    leadId: row.lead_id,
    outcome: row.outcome,
    reasonId: row.reason_id,
    reasonType: (row.reason_type as ReasonType | null) ?? null,
    reasonCode: row.reason_code,
    reasonLabel: row.reason_label,
    nextFollowUpAt: row.next_follow_up_at ? new Date(row.next_follow_up_at).toISOString() : null,
    note: row.note,
    source: row.source,
    actorId: row.actor,
    occurredAt: new Date(row.occurred_at).toISOString(),
  };
}

/** A follow-up further out than this is a typo, not a plan. */
export const MAX_FOLLOW_UP_DAYS = 365;

/** A follow-up must be in the future and within MAX_FOLLOW_UP_DAYS. */
export function assertFollowUpTime(at: Date, now: Date, field = 'nextFollowUpAt'): void {
  const ahead = at.getTime() - now.getTime();
  if (ahead <= 0) {
    throw AppError.of('VALIDATION_ERROR', 'That follow-up time has already passed. Choose a later time.', [
      { field, issue: 'IN_PAST' },
    ]);
  }
  if (ahead > MAX_FOLLOW_UP_DAYS * 86_400_000) {
    throw AppError.of(
      'VALIDATION_ERROR',
      `The follow-up must be within the next ${MAX_FOLLOW_UP_DAYS} days.`,
      [{ field, issue: 'OUT_OF_RANGE' }],
    );
  }
}
