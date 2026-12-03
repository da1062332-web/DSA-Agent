// apps/api/src/modules/crm/leads/lead-score.ts — owner: Bhushan (task P4-02 of the multi-lender plan; migration 0114).
// The lead score: 0-100, so telecallers call the best leads first. Deterministic: the same lead always gets the same score and the
// same reasons, from the lead row alone (no clock, no other module's data). Every point is explained in lead.score_reasons.
//
//   Source          up to 20  how often a lead from this source turns into a loan (referral and walk-in highest)
//   Loan type       up to 15  ticket size and approval odds of the product
//   Completeness    up to 40  mobile 10, a full name of two words 5, e-mail 5, pincode 10, loan amount 10
//   Prime pincode       5     a pincode in a metro area the lenders serve best
//   Engagement    -25 to +20  qualified +20; else interested +15, follow-up booked +8, not interested -25; not reached after 3 calls -10
//   Closed                    a disqualified, not-contactable, merged or archived lead scores 0
// The score is the sum, held within 0 and 100. It is recomputed whenever the lead or its calls change (createLeadScoreSubscriber),
// and at once for a lead a connector creates. A rescore alone does not change the lead's version (lead_touch_row, migration 0114).
import type { DomainEventEnvelope, LeadScoreReason, RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';

export const LEAD_SCORE_MODEL = 'LS-1';

const SOURCE_POINTS: Record<string, [number, string]> = {
  REFERRAL: [20, 'Referral'],
  WALK_IN: [20, 'Walk-in'],
  PHONE: [18, 'Phone enquiry'],
  WEBSITE: [16, 'Website'],
  GOOGLE_ADS: [16, 'Google Ads'],
  FACEBOOK: [15, 'Facebook'],
  JUSTDIAL: [12, 'JustDial'],
  CAMPAIGN: [12, 'Campaign'],
  API: [10, 'Partner system'],
  OTHER: [5, 'Other source'],
};

const PRODUCT_POINTS: Record<string, [number, string]> = {
  HL: [15, 'Home loan'],
  LAP: [15, 'Loan against property'],
  BL: [14, 'Business loan'],
  MSME: [14, 'MSME loan'],
  PL: [12, 'Personal loan'],
  VL: [10, 'Vehicle loan'],
  EL: [8, 'Education loan'],
  GL: [6, 'Gold loan'],
  OTHER: [4, 'Other loan'],
};

/** First three digits of metro pincodes: Delhi, Mumbai and Thane, Pune, Bengaluru, Chennai, Hyderabad, Kolkata, Ahmedabad, Gurugram, Noida. */
export const PRIME_PINCODE_PREFIXES = [
  '110',
  '400',
  '401',
  '411',
  '560',
  '600',
  '500',
  '700',
  '380',
  '122',
  '201',
];

const CLOSED_STATES = ['DISQUALIFIED', 'NOT_CONTACTABLE', 'MERGED', 'ARCHIVED'];

/** The lead fields the score reads. */
export interface ScoreInput {
  source: string;
  product_category: string;
  full_name: string;
  email: string | null;
  pincode: string | null;
  indicative_amount: string | null;
  state: string;
  enquiry_outcome?: string | null;
  contact_attempts: number;
}

export interface LeadScore {
  score: number;
  reasons: LeadScoreReason[];
}

export function scoreLead(lead: ScoreInput): LeadScore {
  const reasons: LeadScoreReason[] = [];
  const add = (code: string, points: number, label: string) => reasons.push({ code, points, label });

  const [sourcePoints, sourceLabel] = SOURCE_POINTS[lead.source] ?? [5, 'Other source'];
  add('SOURCE', sourcePoints, `Source: ${sourceLabel}`);
  const [productPoints, productLabel] = PRODUCT_POINTS[lead.product_category] ?? [4, 'Other loan'];
  add('PRODUCT', productPoints, `Loan type: ${productLabel}`);

  add('MOBILE', 10, 'Mobile number given');
  if (lead.full_name.trim().split(/\s+/).length >= 2) add('FULL_NAME', 5, 'Full name given');
  if (lead.email) add('EMAIL', 5, 'E-mail given');
  if (lead.pincode) add('PINCODE', 10, 'Pincode given');
  if (lead.indicative_amount && Number(lead.indicative_amount) > 0) add('AMOUNT', 10, 'Loan amount given');
  if (lead.pincode && PRIME_PINCODE_PREFIXES.includes(lead.pincode.slice(0, 3)))
    add('PRIME_PINCODE', 5, 'Pincode in a metro area');

  if (lead.state === 'QUALIFIED' || lead.state === 'CONVERTED') add('QUALIFIED', 20, 'Qualified');
  else if (lead.enquiry_outcome === 'INTERESTED') add('INTERESTED', 15, 'Interested on the call');
  else if (lead.enquiry_outcome === 'FOLLOW_UP') add('FOLLOW_UP', 8, 'Follow-up booked');
  else if (lead.enquiry_outcome === 'NOT_INTERESTED') add('NOT_INTERESTED', -25, 'Not interested');
  else if (lead.contact_attempts >= 3)
    add('UNREACHED', -10, `Not reached after ${lead.contact_attempts} calls`);

  const sum = reasons.reduce((s, r) => s + r.points, 0);
  if (CLOSED_STATES.includes(lead.state)) {
    add('CLOSED', -sum, `Lead closed (${lead.state.toLowerCase().replace(/_/g, ' ')})`);
    return { score: 0, reasons };
  }
  return { score: Math.max(0, Math.min(100, sum)), reasons };
}

/**
 * Recompute one lead's score and write it when it changed. Runs in the caller's transaction; the row is locked so a concurrent edit
 * is scored after it, never before. Returns null for an unknown lead.
 */
export async function writeLeadScore(
  tx: Tx,
  tenantId: string,
  leadId: string,
  now: Date,
): Promise<LeadScore | null> {
  const lead = (
    await sql<ScoreInput>`
      select source, product_category, full_name, email, pincode, indicative_amount, state, enquiry_outcome, contact_attempts
        from lead where tenant_id = ${tenantId} and id = ${leadId} for update`.execute(tx)
  ).rows[0];
  if (!lead) return null;
  const scored = scoreLead({ ...lead, contact_attempts: Number(lead.contact_attempts) });
  const reasons = JSON.stringify(scored.reasons);
  await sql`
    update lead set score = ${scored.score}, score_reasons = ${reasons}::jsonb, score_updated_at = ${now}
     where tenant_id = ${tenantId} and id = ${leadId}
       and (score is distinct from ${scored.score} or score_reasons is distinct from ${reasons}::jsonb)`.execute(
    tx,
  );
  return scored;
}

/** The lead events after which the score may differ. */
export const RESCORE_EVENTS: ReadonlySet<string> = new Set([
  'lead.created',
  'lead.state_changed',
  'lead.call_logged',
  'lead.enquiry_recorded',
  'lead.handed_over',
  'lead.converted',
  'lead.merged',
  'lead.restored',
]);

const scoreCtx = (tenantId: string, correlationId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:lead-score',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId,
  now: new Date(),
});

/**
 * Rescores one lead in its own transaction and returns the score, or null when that failed. Best effort: the score is derived data,
 * so a failure (a database without migration 0114) never fails the caller. Used after a lead edit, which emits no outbox event.
 */
export async function rescoreLead(
  deps: ApiDeps,
  tenantId: string,
  leadId: string,
  correlationId: string,
): Promise<LeadScore | null> {
  const ctx = scoreCtx(tenantId, correlationId);
  try {
    return await deps.txRunner.withTenantTx(ctx, (tx) => writeLeadScore(tx, tenantId, leadId, ctx.now));
  } catch {
    // Nothing about the lead is logged.
    return null;
  }
}

/**
 * Outbox subscriber: a lead's score follows its changes. Best effort: the score is derived data, so a failure here (a database
 * without migration 0114 included) never makes the relay retry the event for every other subscriber; the next event rescored it.
 */
export function createLeadScoreSubscriber(
  deps: ApiDeps,
): (ctx: RequestContext, event: DomainEventEnvelope) => Promise<void> {
  return async (relayCtx: RequestContext, event: DomainEventEnvelope) => {
    if (!RESCORE_EVENTS.has(event.type) || event.subject.type !== 'LEAD') return;
    await rescoreLead(deps, relayCtx.principal.tenantId, event.subject.id, relayCtx.correlationId);
  };
}
