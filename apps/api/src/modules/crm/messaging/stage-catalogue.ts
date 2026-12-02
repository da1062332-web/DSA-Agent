// apps/api/src/modules/crm/messaging/stage-catalogue.ts — owner: Prathamesh (P4-08, messaging lane)
// Which domain event is which stage message. Pure: no database, no clock. The six stages are fixed in code (STAGE_TEMPLATE_CODES in the
// contracts); a tenant chooses what is said by writing and approving a template with that code for the channels it wants.
//
//   lead.created                                    -> stage.lead-created        (subject: the lead)
//   application.state_changed to SUBMITTED          -> stage.application-login   (subject: the application; "logged in" = sent to a lender)
//   lender_case.state_changed to QUERY_RAISED       -> stage.query-raised        (subject: the case's application, found by the job)
//   application.state_changed to SANCTIONED         -> stage.sanctioned
//   application.state_changed to REJECTED           -> stage.rejected
//   application.state_changed to DISBURSED          -> stage.disbursed           (fully disbursed; a part payment is not announced)
//
// The query event does not name its application (only the case), so its subject id is null here and the job resolves it.
import type { DomainEventEnvelope, MessageChannel, StageTemplateCode } from '@dsa/contracts';
import type { StageSubjectType } from './subject-contact';

export interface StageTrigger {
  stage: StageTemplateCode;
  subjectType: StageSubjectType;
  /** Null only for a lender-case event: the job finds the application from the case. */
  subjectId: string | null;
  lenderCaseId?: string;
}

/** The channels a stage message may go out on, in the order they are tried. A tenant sends on a channel only if it has an approved template. */
export const STAGE_CHANNELS: readonly MessageChannel[] = ['SMS', 'EMAIL', 'WHATSAPP'];

const text = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

const APPLICATION_STAGE: Record<string, StageTemplateCode> = {
  SUBMITTED: 'stage.application-login',
  SANCTIONED: 'stage.sanctioned',
  REJECTED: 'stage.rejected',
  DISBURSED: 'stage.disbursed',
};

export function stagesFor(event: DomainEventEnvelope): StageTrigger[] {
  const data = event.data as Record<string, unknown>;
  switch (event.type) {
    case 'lead.created':
      return [
        {
          stage: 'stage.lead-created',
          subjectType: 'LEAD',
          subjectId: text(data.leadId) ?? event.subject.id,
        },
      ];
    case 'application.state_changed': {
      const to = text(data.to);
      const stage = to ? APPLICATION_STAGE[to] : undefined;
      if (!stage || text(data.from) === to) return [];
      return [
        { stage, subjectType: 'LOAN_APPLICATION', subjectId: text(data.applicationId) ?? event.subject.id },
      ];
    }
    case 'lender_case.state_changed': {
      if (text(data.toStatus) !== 'QUERY_RAISED') return [];
      const lenderCaseId = text(data.lenderCaseId) ?? event.subject.id;
      return [
        { stage: 'stage.query-raised', subjectType: 'LOAN_APPLICATION', subjectId: null, lenderCaseId },
      ];
    }
    default:
      return [];
  }
}

/** Whether a stage tells the customer about a sanction, so the amount in the message is the sanctioned amount. */
export const isSanctionStage = (stage: StageTemplateCode): boolean =>
  stage === 'stage.sanctioned' || stage === 'stage.disbursed';
