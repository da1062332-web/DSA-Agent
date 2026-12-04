// apps/api/src/modules/crm/leads/lead-intake-port.ts — owner: Bhushan (task P4-14). LeadIntakePort (Contracts section 4, added 2026-12-04):
// a missed call or an IVR choice reported by the telephony provider becomes a lead through LeadService.createLead, in the caller's
// transaction: the same validation, dedupe (a repeat caller lands on the duplicate review like any other lead), routing, consent, audit and
// outbox as POST /v1/leads. The caller passes a service principal that holds lead.create for the lead's branch only.
//
// The caller gave no name, so the lead is named after the channel ("Missed call caller", "IVR caller"); the telecaller corrects it on the
// first call. Calling the business's number to ask for a call back is the contact consent (purpose CONTACT, channel PHONE).
import type { LeadIntakePort } from '@dsa/contracts';
import type { LeadService } from './lead-service';
import { writeLeadScore } from './lead-score';
import { CreateLeadInputSchema } from './types';

const NAME: Record<'MISSED_CALL' | 'IVR', string> = {
  MISSED_CALL: 'Missed call caller',
  IVR: 'IVR caller',
};

export function createLeadIntakePort(makeService: () => LeadService): LeadIntakePort {
  return {
    async createFromChannel(tx, ctx, cmd) {
      const input = CreateLeadInputSchema.parse({
        fullName: NAME[cmd.subSource],
        mobile: cmd.mobile,
        productCategory: cmd.productCategory,
        branchId: cmd.branchId,
        source: 'PHONE',
        subSource: cmd.subSource,
        consent: { purpose: 'CONTACT', noticeVersion: 'telephony-v1', channel: 'PHONE' },
      });
      const created = await makeService().createLead(tx, ctx, input, cmd.idempotencyKey);
      if (!created.isReplayed)
        await writeLeadScore(tx, ctx.principal.tenantId as string, created.resource.id, ctx.now);
      return { leadId: created.resource.id, replayed: created.isReplayed };
    },
  };
}
