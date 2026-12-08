// packages/contracts/src/fakes/fake-application.ts — owner: Dev 3 (Gate 1 deliverable)
import type { RequestContext, Tx } from '../kernel';
import type {
  ApplicationPort,
  ApplicationRollUpCommand,
  ApplicationRollUpResult,
  ApplicationSummary,
  CreateDraftFromConversionCommand,
  SubmissionDocuments,
} from '../ports/application-port';

export class FakeApplicationPort implements ApplicationPort {
  readonly commands: CreateDraftFromConversionCommand[] = [];
  /** Keyed by applicationId; tests seed it. An application without an entry has a complete, empty checklist. */
  readonly submissionDocuments = new Map<string, SubmissionDocuments>();
  /** Keyed by `${tenantId}:${applicationId}`; tests seed it with seedApplication. */
  readonly applications = new Map<string, ApplicationSummary>();
  /** Every roll-up applied, in order, with the tenant it ran in. */
  readonly rollUps: (ApplicationRollUpCommand & { tenantId: string })[] = [];

  /**
   * Fee disclosures keyed by `${applicationId}:${lenderId}` (RBI 101N). A key that is not set reads as disclosed, so tests that are not
   * about disclosure need no setup; set a key to null to say the customer was never shown the lender's terms.
   */
  readonly feeDisclosures = new Map<string, { id: string; disclosedAt: string } | null>();

  async getFeeDisclosure(
    _tx: Tx,
    _ctx: RequestContext,
    applicationId: string,
    lenderId: string,
  ): Promise<{ id: string; disclosedAt: string } | null> {
    const key = `${applicationId}:${lenderId}`;
    if (this.feeDisclosures.has(key)) return this.feeDisclosures.get(key) ?? null;
    return { id: 'fdc_01JZ0000000000000000000000', disclosedAt: '2026-12-01T00:00:00.000Z' };
  }

  seedApplication(tenantId: string, application: ApplicationSummary): void {
    this.applications.set(`${tenantId}:${application.id}`, { ...application });
  }

  /** The checklist items reported through onChecklistItemChanged, in order. */
  readonly checklistChanges: string[] = [];

  async createDraftFromConversion(
    _tx: Tx,
    _ctx: RequestContext,
    cmd: CreateDraftFromConversionCommand,
  ): Promise<{ applicationId: string; status: 'DRAFT' }> {
    this.commands.push(cmd);
    return {
      applicationId: `app_${cmd.leadId.replace(/^lead_/, '')}`,
      status: 'DRAFT',
    };
  }

  async getSubmissionDocuments(
    _tx: Tx,
    _ctx: RequestContext,
    applicationId: string,
  ): Promise<SubmissionDocuments> {
    return this.submissionDocuments.get(applicationId) ?? { complete: true, documents: [] };
  }

  async getApplicationSummary(
    _tx: Tx,
    ctx: RequestContext,
    applicationId: string,
  ): Promise<ApplicationSummary | null> {
    const a = this.applications.get(`${ctx.principal.tenantId}:${applicationId}`);
    return a ? { ...a } : null;
  }

  async rollUpStatus(
    _tx: Tx,
    ctx: RequestContext,
    cmd: ApplicationRollUpCommand,
  ): Promise<ApplicationRollUpResult | null> {
    const key = `${ctx.principal.tenantId}:${cmd.applicationId}`;
    const a = this.applications.get(key);
    if (!a) return null;
    const fromStatus = a.status;
    const changed = a.status !== cmd.toStatus || a.subStatus !== cmd.toSubStatus;
    if (changed) {
      this.rollUps.push({ ...cmd, tenantId: ctx.principal.tenantId });
      this.applications.set(key, {
        ...a,
        status: cmd.toStatus,
        subStatus: cmd.toSubStatus,
        version: a.version + 1,
      });
    }
    return { applicationId: a.id, fromStatus, toStatus: cmd.toStatus, changed };
  }

  async onChecklistItemChanged(
    _tx: Tx,
    _ctx: RequestContext,
    checklistItemId: string,
  ): Promise<{ advanced: boolean }> {
    this.checklistChanges.push(checklistItemId);
    return { advanced: false };
  }
}
