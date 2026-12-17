// packages/contracts/src/events.ts — owner: Dev 1 — frozen at Gate 1 (Contracts §10)
// Outbox events are written in the MVP and relayed later (TASK-403). `data` holds IDs and non-sensitive fields only.
import { z } from 'zod';

export const DOMAIN_EVENT_TYPES = [
  'lead.created',
  'lead.assigned',
  'lead.duplicate_flagged',
  'lead.state_changed',
  'lead.converted',
  'consent.granted',
  'consent.withdrawn',
  'customer.created',
  'customer.updated',
  'task.created',
  'task.completed',
  'application.created',
  'application.state_changed',
  'checklist.changed',
  'lender_case.submitted',
  'lender_case.state_changed',
  'data.shared',
  'rule_set.published',
  'rule_set.suspended',
  // Added 2026-10-19 (audit follow-up; Contracts §15): lead/customer merge, application parties and owners, user lifecycle,
  // inbound provider webhooks.
  'lead.merged',
  'duplicate_review.resolved',
  'customer.merged',
  'application.party_added',
  'application.party_removed',
  'application.assigned',
  'user.invited',
  'user.deactivated',
  'user.suspended',
  'user.reactivated',
  'user.roles_changed',
  'user.transfer_scheduled',
  'user.transferred',
  'integration.webhook_received',
  // Added 2026-11-27 (P1-04, Dipanshu; Contracts §15): a lender policy version activated (maker-checker) or retired.
  'lender_policy.activated',
  'lender_policy.retired',
  // Added 2026-11-27 (P2-01; Contracts §15). MOD-SND has emitted these since migration 0031, but they were never
  // registered: the outbox relay casts rows to DomainEventEnvelope rather than parsing, so unregistered types were
  // delivered without complaint and no subscriber could name one in a type-safe comparison.
  // disbursement.verified is the qualifying event the commission engine reacts to.
  'sanction.recorded',
  'sanction.cancelled',
  'sanction.expired',
  'disbursement.recorded',
  'disbursement.verified',
  // Added 2026-11-28 (P1-03; Contracts §15): property collateral on an application.
  'application.collateral_added',
  'application.collateral_updated',
  'application.collateral_removed',
  // Added 2026-12-01 (P4-04, Dipanshu; Contracts §15): an application's product variant changed, and insurance sold with it.
  'application.variant_changed',
  'application.insurance_added',
  'application.insurance_removed',
  // Added 2026-12-02 (P4-12, Dipanshu; Contracts §15): a support ticket was reported, changed status, and missed its SLA. Ids, codes and
  // user ids only: never the ticket's free text.
  'support_ticket.created',
  'support_ticket.status_changed',
  'support_ticket.sla_breached',
  // Added 2026-11-28 (P4-15, Vaibhav; Contracts §15): a bank-statement analysis sent to the provider, and its result.
  'bank_analysis.submitted',
  'bank_analysis.completed',
  'bank_analysis.failed',
  // Added 2026-11-30 (P3-03, Prathamesh; Contracts §15): a provider receipt moved a message forward, a customer replied, and a customer
  // opted out (STOP). IDs and the new status only: never a mobile number or any text of a reply.
  'message.status_changed',
  'message.reply_received',
  'message.opted_out',
  // Added 2026-11-30 (P4-08, Prathamesh; Contracts section 15): a drip campaign was created, changed, activated or paused. IDs and the status only.
  'drip_campaign.created',
  'drip_campaign.updated',
  'drip_campaign.activated',
  'drip_campaign.paused',
  // Added 2026-12-01 (P3-01, Bhushan; Contracts §15): a telecaller logged a call outcome on a lead, and handed a lead to the
  // branch relationship manager.
  'lead.call_logged',
  'lead.handed_over',
  // Added 2026-12-01 (P4-07, Prathamesh; Contracts section 15): a document version was scanned (MOD-DOC has emitted this since 2026-10-19 without
  // registering it, so no subscriber could name it in a type-safe comparison), and the masked fields of a version were read. IDs and a status only.
  'document.scanned',
  'document.extracted',
  // Added 2026-12-01 (P4-16, Prathamesh; Contracts section 15): an application was checked for fraud and risk, and a HIGH result was overridden.
  // IDs, the band and whether the application was put on hold: never an identifier of the applicant.
  'fraud_check.completed',
  'fraud_check.overridden',
  // Added 2026-12-02 (P4-01, Bhushan; Contracts §15): an enquiry outcome (interested, not interested, follow up) or a disqualification
  // with its reason was recorded on a lead. IDs, the outcome and the reason code only; never a name, mobile or note.
  'lead.enquiry_recorded',
  // Added 2026-12-03 (P4-03, Bhushan; Contracts §15): a customer's PAN is held by another customer (written since P1-02, now named here
  // so the duplicate-review subscriber can compare it type-safely), and a lender's dedupe answer was recorded on a lender case. IDs, the
  // match kind and the outcome only; never a PAN, a name or the lender's reference.
  'customer.duplicate_suspected',
  'lender_case.dedupe_recorded',
  // Added 2026-12-08 (F-03, Dipanshu; Contracts §15): the nightly job found a lender agreement (empanelment) past its end date and marked it
  // EXPIRED. IDs, the DSA code and the end date only.
  'empanelment.expired',
  // Added 2026-12-08 (F-08, Vaibhav, built by Bhushan; Contracts §15): an Account Aggregator consent request was raised, and the customer's
  // decision on it (or its expiry). IDs and the status only; never the consent handle, a mobile number or any account detail.
  'aa_consent.requested',
  'aa_consent.approved',
  'aa_consent.rejected',
  'aa_consent.expired',
  // Added 2026-12-08 (F-04, Devyani, built by Bhushan; Contracts §15): a month's staff incentive run was prepared, approved or cancelled. IDs,
  // the month, the line count and the total only; never a name or a per-person amount.
  'staff_incentive.run_prepared',
  'staff_incentive.run_approved',
  'staff_incentive.run_cancelled',
  // Added 2026-12-14 (calling lists, Bhushan; Contracts §15): a list was uploaded, its entries were shared out, and a telecaller recorded
  // what happened to one. IDs, counts and the outcome only; never a name, mobile or note.
  'calling_list.uploaded',
  'calling_list.assigned',
  'calling_list.outcome_recorded',
  // Added 2026-12-16 (P2-02, Bhushan; Contracts §15): a payout was cancelled, with or without a replacement; finance proposes taking back
  // the commission booked on it. IDs and the status it had only; never the reason text or an amount.
  'disbursement.voided',
  // Added 2026-12-17 (CMP-NTF.01.1, Bhushan; Contracts §15): a complaint was raised, given an owner, resolved or reopened, and a verification
  // request was raised, given a verifier or completed. They name who did it so that person is not told about their own action. IDs, the
  // category, the type and the status only; never the description, the resolution text, the findings or a name.
  'complaint.created',
  'complaint.assigned',
  'complaint.resolved',
  'complaint.reopened',
  'verification.requested',
  'verification.assigned',
  'verification.completed',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export const DomainEventEnvelope = z.object({
  id: z.string(),
  type: z.enum(DOMAIN_EVENT_TYPES),
  version: z.number().int().positive(),
  tenantId: z.string(),
  occurredAt: z.string(),
  correlationId: z.string(),
  causationId: z.string().nullable(),
  // Loop prevention: 0–3, enforced by a CHECK constraint. Events emitted inside a request use chainDepth 0.
  chainDepth: z.number().int().min(0).max(3),
  subject: z.object({ type: z.string(), id: z.string() }),
  data: z.record(z.string(), z.unknown()),
});
export type DomainEventEnvelope = z.infer<typeof DomainEventEnvelope>;
