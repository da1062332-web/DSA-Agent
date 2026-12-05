// packages/contracts/src/ports/lead-intake-port.ts — owner: Bhushan (task P4-14). Added 2026-12-04 (Contracts section 15), additive.
// Another module's channel (a missed call or an IVR choice reported by the telephony provider) creates a lead through the leads
// module's own create path, in the caller's transaction: the same validation, dedupe, routing, consent, audit and outbox as
// POST /v1/leads. The caller's ctx is a service principal holding lead.create for the branch the lead goes to.
import type { RequestContext, Tx } from '../kernel';

export interface ChannelLeadCommand {
  mobile: string;
  branchId: string;
  productCategory: string;
  /** PHONE sub-source: MISSED_CALL or IVR. */
  subSource: 'MISSED_CALL' | 'IVR';
  /** Stable per provider event, so a repeated event never creates a second lead. */
  idempotencyKey: string;
}

export interface LeadIntakePort {
  createFromChannel(
    tx: Tx,
    ctx: RequestContext,
    cmd: ChannelLeadCommand,
  ): Promise<{ leadId: string; replayed: boolean }>;
}
