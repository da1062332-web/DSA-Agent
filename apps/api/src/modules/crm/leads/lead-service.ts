// apps/api/src/modules/crm/leads/lead-service.ts — owner: Dev 5 (MOD-04 Leads)
import {
  AppError,
  coarseDisqualificationReason,
  DEDUPE_MATCH_REASONS as DEDUPE_REASONS,
  DISQUALIFY_REASON_TYPES,
  type DedupeMatchReason,
  type ApplicationPort,
  type AuditPort,
  type DecisionPort,
  type IdGenerator,
  type OutboxPort,
  type RequestContext,
  type TaskPort,
  type Tx,
  type UserDirectoryPort,
  type PincodeDirectoryPort,
  assertKnownPincode,
} from '@dsa/contracts';
import { ulid } from 'ulid';
import type { ConsentResource } from '../customers/types';
import { requestHash } from '@dsa/kernel';
import { sql } from 'kysely';
import { getScopeFilter, requireLeadAccess, requirePermission } from './authz-helper';
import {
  assertNoS3Data,
  computeEmailHash,
  computeMobileHash,
  mobileHashCandidates,
  maskEmail,
  maskMobile,
  normalizeEmail,
  normalizeMobile,
  validatePincode,
} from './normalizer';
import { assertFollowUpTime, pickReason } from './reasons';
import { findDedupeCandidates } from './lead-dedupe';
import type { LeadAssignmentRow, LeadRepository, LeadRow, ReasonRow } from './repository';
import { validateLeadTransition } from './state-machine';

/** P4-01: the states in which an enquiry outcome may be recorded. */
const ENQUIRY_OPEN_STATES: LeadRow['state'][] = ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'];

/** P4-03: a year of birth may not be after the current year (the schema already bounds it to 1900-2100). */
function checkBirthYear(year: number | null | undefined, now: Date): number | null {
  if (year == null) return null;
  if (year > now.getUTCFullYear()) {
    throw AppError.of('VALIDATION_ERROR', 'The year of birth cannot be in the future.', [
      { field: 'birthYear', issue: 'IN_FUTURE' },
    ]);
  }
  return year;
}

function parseLockVersion(ifMatch: string): number {
  const cleaned = ifMatch.replace(/^W\//, '').replace(/^"|"$/g, '');
  const v = parseInt(cleaned, 10);
  if (isNaN(v)) {
    throw AppError.of('VERSION_CONFLICT', 'Malformed ETag / If-Match header value');
  }
  return v;
}
import type {
  AssignLeadInput,
  ConvertLeadInput,
  CreateLeadInput,
  LeadConversionResult,
  LeadListQuery,
  LeadTransitionInput,
  MaskedLeadResource,
  UpdateLeadInput,
} from './types';

export interface LeadServiceDeps {
  repository: LeadRepository;
  decisionPort?: DecisionPort;
  applicationPort?: ApplicationPort;
  taskPort?: TaskPort;
  userDirectoryPort?: UserDirectoryPort;
  auditPort?: AuditPort;
  outboxPort?: OutboxPort;
  idGenerator?: IdGenerator;
  /** Real-pincode check: a pincode must be on the India Post list. Absent in unit tests (any six digits pass). */
  pincodeDirectory?: PincodeDirectoryPort;
}

export class LeadService {
  constructor(private readonly deps: LeadServiceDeps) {}

  private nextId(prefix: string): string {
    return `${prefix}_${ulid()}`;
  }

  toResource(lead: LeadRow): MaskedLeadResource {
    return {
      id: lead.id,
      tenantId: lead.tenant_id,
      branchId: lead.branch_id,
      fullName: lead.full_name,
      mobileMasked: maskMobile(lead.mobile_e164),
      emailMasked: maskEmail(lead.email),
      productCategory: lead.product_category,
      indicativeAmount: lead.indicative_amount
        ? { amount: lead.indicative_amount, currency: lead.amount_currency }
        : null,
      pincode: lead.pincode,
      preferredLanguage: lead.preferred_language ?? null,
      birthYear: lead.birth_year ?? null,
      source: lead.source,
      subSource: lead.sub_source,
      campaign: lead.campaign,
      utm: lead.utm,
      connectorId: lead.connector_id,
      state: lead.state,
      ownerUserId: lead.owner_user_id,
      ownerQueueId: lead.owner_queue_id,
      priority: lead.priority,
      customerId: lead.customer_id,
      applicationId: lead.application_id,
      duplicateFlag: lead.duplicate_flag,
      duplicateCandidateIds: lead.duplicate_candidate_ids ?? [],
      contactAttempts: lead.contact_attempts,
      tags: lead.tags ?? [],
      nextFollowUpAt: lead.next_follow_up_at ? new Date(lead.next_follow_up_at).toISOString() : null,
      qualApplicantType: lead.qual_applicant_type,
      qualRequestedAmount: lead.qual_requested_amount
        ? { amount: lead.qual_requested_amount, currency: lead.amount_currency }
        : null,
      qualTenureMonths: lead.qual_tenure_months,
      qualPurposeCode: lead.qual_purpose_code,
      disqualificationReason:
        (lead.disqualification_reason as MaskedLeadResource['disqualificationReason']) ?? null,
      enquiryOutcome: (lead.enquiry_outcome as MaskedLeadResource['enquiryOutcome']) ?? null,
      reasonId: lead.reason_id ?? null,
      score: lead.score ?? null,
      scoreReasons: Array.isArray(lead.score_reasons)
        ? (lead.score_reasons as MaskedLeadResource['scoreReasons'])
        : typeof lead.score_reasons === 'string'
          ? (JSON.parse(lead.score_reasons) as MaskedLeadResource['scoreReasons'])
          : [],
      lockVersion: lead.lock_version,
      createdAt: new Date(lead.created_at).toISOString(),
      updatedAt: new Date(lead.updated_at).toISOString(),
    };
  }

  /**
   * SUB-LEAD.05 routing for a new lead. P3-01 first: a lead with a preferred language goes to the best telecaller queue for
   * that language and its pincode (UserDirectoryPort.findTelecallerQueue), to a member picked round-robin, or to the queue
   * itself when no member is available. With no matching telecaller queue, the branch routing below runs unchanged.
   * With the rule engine, DK-lead.assignment picks the pool and strategy (its default
   * output sends the lead to the branch UNASSIGNED queue). Without it, the branch INTAKE queue is used with round-robin.
   * A branch without the queue it needs leaves the lead with the creator. Only that expected refusal is handled here;
   * a database error propagates, because the transaction can no longer be used.
   */
  async routeNewLead(
    tx: Tx,
    ctx: RequestContext,
    input: CreateLeadInput,
  ): Promise<{ ownerUserId: string | null; ownerQueueId: string | null; decisionRecordId: string | null }> {
    const directory = this.deps.userDirectoryPort;
    const queueOf = async (kind: 'INTAKE' | 'UNASSIGNED'): Promise<string | null> => {
      if (!directory) return null;
      try {
        return (await directory.findBranchQueue(tx, input.branchId, kind)).queueId;
      } catch (err) {
        if (err instanceof AppError && (err.code === 'INVALID_STATE' || err.code === 'NOT_FOUND'))
          return null;
        throw err;
      }
    };
    const roundRobin = async (queueId: string) =>
      directory ? await directory.pickRoundRobin(tx, queueId) : null;
    // The caller owns the lead when nothing routes it, unless the caller is a service (a lead-source webhook, a missed call): a service is not
    // a user and cannot own a lead, so its lead goes to the branch's intake queue (P4-14).
    const callerOrIntake = async (decisionRecordId: string | null) => {
      if (ctx.principal.kind === 'SERVICE') {
        const queueId = (await queueOf('INTAKE')) ?? (await queueOf('UNASSIGNED'));
        if (queueId) return { ownerUserId: null, ownerQueueId: queueId, decisionRecordId };
        // No intake queue in the branch (a branch set up without queues): a partner's own link goes to the partner's relationship manager.
        if (input.connectorId) {
          const rm = await sql<{ id: string }>`
            SELECT u.id FROM app.connector c JOIN app.app_user u ON u.id = c.relationship_owner_user_id AND u.tenant_id = c.tenant_id
             WHERE c.tenant_id = ${ctx.principal.tenantId} AND c.id = ${input.connectorId} AND u.status = 'ACTIVE' AND u.user_type = 'STAFF'`.execute(
            tx,
          );
          if (rm.rows[0]) return { ownerUserId: rm.rows[0].id, ownerQueueId: null, decisionRecordId };
        }
        // A service cannot own a lead, so with nowhere to send it the request is refused plainly, not with a database error.
        throw AppError.of(
          'INVALID_STATE',
          'This branch has no intake queue to receive new leads. Ask your administrator to set one up.',
          [{ field: 'branchId', issue: 'NO_INTAKE_QUEUE' }],
        );
      }
      return { ownerUserId: ctx.principal.id, ownerQueueId: null, decisionRecordId };
    };

    if (input.preferredLanguage && directory?.findTelecallerQueue) {
      const telecaller = await directory.findTelecallerQueue(tx, {
        branchId: input.branchId,
        language: input.preferredLanguage,
        pincode: input.pincode ?? null,
      });
      if (telecaller) {
        const picked = await roundRobin(telecaller.queueId);
        return picked
          ? { ownerUserId: picked.userId, ownerQueueId: null, decisionRecordId: null }
          : { ownerUserId: null, ownerQueueId: telecaller.queueId, decisionRecordId: null };
      }
    }

    if (this.deps.decisionPort) {
      const local = new Date(ctx.now.getTime() + 330 * 60_000); // IST, the tenants' business timezone
      const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
      const decision = await this.deps.decisionPort.decide(tx, ctx, {
        decisionKey: 'DK-lead.assignment',
        scope: { branchId: input.branchId },
        subject: { type: 'LEAD', id: 'new' },
        facts: {
          lead: {
            branch_id: input.branchId,
            product_category: input.productCategory,
            source: input.source,
            indicative_amount: input.indicativeAmount ?? undefined,
            pincode: input.pincode ?? undefined,
          },
          context: { local_hour: local.getUTCHours(), local_weekday: weekdays[local.getUTCDay()]! },
        },
        evaluationTime: ctx.now.toISOString(),
        idempotencyKey: `lead_route:${ctx.correlationId}`,
      });
      const out = decision.outputs;
      if (out) {
        const pool = out.pool;
        if ('userId' in pool) {
          const user = directory ? await directory.getUser(tx, pool.userId) : null;
          if (!directory || (user && user.status === 'ACTIVE')) {
            return {
              ownerUserId: pool.userId,
              ownerQueueId: null,
              decisionRecordId: decision.decisionRecordId,
            };
          }
        } else {
          const queueId =
            'queueId' in pool ? pool.queueId : ((await queueOf('UNASSIGNED')) ?? (await queueOf('INTAKE')));
          if (queueId) {
            const picked = out.strategy === 'ROUND_ROBIN' ? await roundRobin(queueId) : null;
            return picked
              ? {
                  ownerUserId: picked.userId,
                  ownerQueueId: null,
                  decisionRecordId: decision.decisionRecordId,
                }
              : { ownerUserId: null, ownerQueueId: queueId, decisionRecordId: decision.decisionRecordId };
          }
        }
      }
      return callerOrIntake(decision.decisionRecordId);
    }

    const intake = await queueOf('INTAKE');
    if (intake) {
      const picked = await roundRobin(intake);
      return picked
        ? { ownerUserId: picked.userId, ownerQueueId: null, decisionRecordId: null }
        : { ownerUserId: null, ownerQueueId: intake, decisionRecordId: null };
    }
    return callerOrIntake(null);
  }

  /** A first-contact task needs an owner who can hold tasks: a user, or an active queue whose record types include TASK. */
  private async canOwnTasks(tx: Tx, lead: LeadRow): Promise<boolean> {
    if (lead.owner_user_id) return true;
    if (!lead.owner_queue_id) return false;
    if (!this.deps.userDirectoryPort) return true;
    const queue = await this.deps.userDirectoryPort.getQueue(tx, lead.owner_queue_id);
    return Boolean(queue && queue.active && queue.recordTypes.includes('TASK'));
  }

  /**
   * API-LEAD-001: Create Lead
   */
  async createLead(
    tx: Tx,
    ctx: RequestContext,
    input: CreateLeadInput,
    idempotencyKey: string,
  ): Promise<{ resource: MaskedLeadResource; etag: string; isReplayed: boolean }> {
    const tenantId = ctx.principal.tenantId;
    const hash = requestHash({
      key: idempotencyKey,
      method: 'POST',
      path: '/v1/leads',
      body: input,
    });

    // Idempotency replay check
    const existingIdem = await this.deps.repository.getIdempotency(
      tx,
      tenantId,
      ctx.principal.id,
      idempotencyKey,
    );
    if (existingIdem && existingIdem.status === 'COMPLETED' && existingIdem.response_body) {
      if (existingIdem.request_hash && existingIdem.request_hash !== hash) {
        throw AppError.of('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request.');
      }
      return {
        resource: existingIdem.response_body as unknown as MaskedLeadResource,
        etag: `"${existingIdem.response_body.lockVersion ?? 0}"`,
        isReplayed: true,
      };
    }
    if (existingIdem && existingIdem.status === 'IN_PROGRESS') {
      throw AppError.of('IDEMPOTENCY_IN_PROGRESS', 'A request with this idempotency key is in progress.');
    }

    // Permission check
    requirePermission(ctx, 'lead.create');

    // Scope check: if caller has BRANCH scope only, branchId must be permitted
    const branchGrants = ctx.principal.grants.filter((g) => g.code === 'lead.create' && g.scope === 'BRANCH');
    if (branchGrants.length > 0) {
      const allowedBranches = new Set<string>();
      for (const g of branchGrants) {
        for (const b of g.branchIds) allowedBranches.add(b);
      }
      if (ctx.principal.primaryBranchId) allowedBranches.add(ctx.principal.primaryBranchId);
      if (!allowedBranches.has(input.branchId)) {
        throw AppError.of('FORBIDDEN', `Cannot create lead in branch ${input.branchId}`);
      }
    }

    // Normalizations & validations
    const mobileE164 = normalizeMobile(input.mobile);
    const mobileHash = computeMobileHash(tenantId, mobileE164);
    const emailNorm = normalizeEmail(input.email);
    const emailHash = emailNorm ? computeEmailHash(tenantId, emailNorm) : null;
    const pincode = validatePincode(input.pincode);
    await assertKnownPincode(this.deps.pincodeDirectory, tx, pincode);
    const birthYear = checkBirthYear(input.birthYear, ctx.now);

    // Free text S3 protection
    assertNoS3Data(input.fullName, 'fullName');
    assertNoS3Data(input.subSource, 'subSource');
    assertNoS3Data(input.campaign, 'campaign');

    // Duplicate detection
    const existingMatches = await this.deps.repository.findLeadsByMobileHash(
      tx,
      tenantId,
      mobileHashCandidates(tenantId, mobileE164),
    );
    let duplicateFlag: MaskedLeadResource['duplicateFlag'] = 'NONE';
    const duplicateCandidateIds: string[] = [];

    let duplicateDecisionId: string | null = null;
    if (this.deps.decisionPort) {
      // decide() never throws for business outcomes; a throw means the transaction is unusable, so it propagates.
      {
        const decision = await this.deps.decisionPort.decide(tx, ctx, {
          decisionKey: 'DK-lead.duplicate',
          scope: { branchId: input.branchId },
          subject: { type: 'LEAD', id: 'new' },
          facts: {
            pair: {
              same_mobile: existingMatches.length > 0,
              same_email:
                !!emailHash && existingMatches.some((m) => !!m.email_hash && m.email_hash.equals(emailHash)),
              name_similarity: '1.0',
              days_since_existing_created: 0,
              same_branch: existingMatches.some((m) => m.branch_id === input.branchId),
            },
            existing: {
              type: 'LEAD',
              state: existingMatches[0]?.state ?? 'NEW',
              is_open: existingMatches.some((m) =>
                ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'].includes(m.state),
              ),
            },
          },
          evaluationTime: ctx.now.toISOString(),
          idempotencyKey: `lead_dup:${idempotencyKey}`,
        });
        duplicateDecisionId = decision.decisionRecordId;
        if (decision.outputs?.classification) {
          duplicateFlag = decision.outputs.classification;
          for (const m of existingMatches) duplicateCandidateIds.push(m.id);
        }
      }
    }

    if (duplicateFlag === 'NONE' && existingMatches.length > 0) {
      const openMatch = existingMatches.find((m) =>
        ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'].includes(m.state),
      );
      if (openMatch) {
        duplicateFlag = openMatch.branch_id === input.branchId ? 'EXACT' : 'POSSIBLE';
        for (const m of existingMatches) duplicateCandidateIds.push(m.id);
      }
    }

    // P4-03 (M-115): the e-mail and the name with birth year and pincode. These only ever flag a POSSIBLE duplicate; the mobile match
    // above keeps its own classification. Each pair carries the reasons it matched.
    const mobileFlagged = new Set(duplicateCandidateIds);
    const matchReasons = new Map<string, DedupeMatchReason[]>(
      [...mobileFlagged].map((id) => [id, ['MOBILE']]),
    );
    const extraCandidates = await findDedupeCandidates(
      this.deps.repository,
      tx,
      tenantId,
      { fullName: input.fullName, emailHash, pincode, birthYear },
      existingMatches,
    );
    for (const c of extraCandidates) {
      matchReasons.set(c.lead.id, c.reasons);
      if (!mobileFlagged.has(c.lead.id)) duplicateCandidateIds.push(c.lead.id);
    }
    if (duplicateFlag === 'NONE' && extraCandidates.length > 0) duplicateFlag = 'POSSIBLE';

    // Owner determination (BR-DOM-003: owner required)
    let ownerUserId: string | null = null;
    let ownerQueueId: string | null = null;

    // Check if user has OWN scope grant exclusively
    let routingDecisionId: string | null = null;
    const isOwnOnly = ctx.principal.grants.every((g) => g.code !== 'lead.create' || g.scope === 'OWN');
    if (isOwnOnly) {
      ownerUserId = ctx.principal.id;
    } else {
      const routed = await this.routeNewLead(tx, ctx, input);
      ownerUserId = routed.ownerUserId;
      ownerQueueId = routed.ownerQueueId;
      routingDecisionId = routed.decisionRecordId;
    }

    // Default fallback to ensure owner_present constraint
    if (!ownerUserId && !ownerQueueId) {
      ownerUserId = ctx.principal.id;
    }

    const leadId = this.nextId('lead');
    const now = ctx.now;

    const leadRow: LeadRow = {
      id: leadId,
      tenant_id: tenantId,
      branch_id: input.branchId,
      full_name: input.fullName.trim(),
      mobile_e164: mobileE164,
      mobile_hash: mobileHash,
      email: emailNorm,
      email_hash: emailHash,
      product_category: input.productCategory,
      indicative_amount: input.indicativeAmount?.amount ?? null,
      amount_currency: input.indicativeAmount?.currency ?? 'INR',
      pincode: pincode,
      preferred_language: input.preferredLanguage ?? null,
      birth_year: birthYear,
      source: input.source,
      sub_source: input.subSource ?? null,
      campaign: input.campaign ?? null,
      utm: input.utm ?? null,
      connector_id: input.connectorId ?? null,
      referred_at: input.connectorId ? now : null,
      state: 'NEW',
      disqualification_reason: null,
      qual_applicant_type: null,
      qual_requested_amount: null,
      qual_tenure_months: null,
      qual_purpose_code: null,
      qual_monthly_income: null,
      owner_user_id: ownerUserId,
      owner_queue_id: ownerQueueId,
      priority: input.priority ?? 'MEDIUM',
      customer_id: null,
      application_id: null,
      duplicate_flag: duplicateFlag,
      duplicate_candidate_ids: duplicateCandidateIds,
      last_duplicate_decision_id: duplicateDecisionId,
      last_routing_decision_id: routingDecisionId,
      contact_attempts: 0,
      tags: input.tags ?? [],
      next_follow_up_at: null,
      lock_version: 0,
      created_at: now,
      created_by: ctx.principal.id,
      updated_at: now,
      updated_by: ctx.principal.id,
    };

    // A referral can only be attributed to an ACTIVE connector. A suspended, terminated or pending connector cannot receive new referrals
    // (AUD-P1-04, docs/CONNECTOR_COMPREHENSIVE_AUDIT.md). The foreign key only checks that the connector exists.
    if (input.connectorId) {
      const connector = await sql<{ status: string }>`
        SELECT status FROM app.connector
         WHERE tenant_id = ${tenantId} AND id = ${input.connectorId}`.execute(tx);
      if (connector.rows[0]?.status !== 'ACTIVE') {
        throw AppError.of(
          'INVALID_STATE',
          'This connector is not active, so it cannot be given new referrals.',
          [{ field: 'connectorId', issue: 'CONNECTOR_NOT_ACTIVE' }],
        );
      }
    }

    // 1. Insert Lead
    await this.deps.repository.insertLead(tx, leadRow);

    // TC-LEAD-WF2-028: the first owner is an assignment too, so Assigned by, Assigned time and reason are filled from the start.
    await this.deps.repository.insertLeadAssignment(tx, {
      id: this.nextId('asg'),
      tenant_id: tenantId,
      lead_id: leadId,
      from_user_id: null,
      from_queue_id: null,
      to_user_id: leadRow.owner_user_id,
      to_queue_id: leadRow.owner_user_id ? null : leadRow.owner_queue_id,
      reason_code: isOwnOnly ? 'MANUAL' : 'AUTO_ROUTING',
      actor: ctx.principal.id,
      decision_record_id: routingDecisionId,
      assigned_at: now,
    });

    // 1b. SUB-LEAD.04: each duplicate pair waits for a merge-or-dismiss decision (API-LEAD-008).
    if (duplicateFlag !== 'NONE' && this.deps.repository.insertDuplicateReviews) {
      await this.deps.repository.insertDuplicateReviews(
        tx,
        [...new Set(duplicateCandidateIds)].map((existingId) => ({
          id: this.nextId('dup'),
          tenant_id: tenantId,
          left_id: existingId,
          right_id: leadId,
          classification: mobileFlagged.has(existingId)
            ? (duplicateFlag as 'POSSIBLE' | 'EXACT' | 'ATTRIBUTION_CONFLICT')
            : 'POSSIBLE',
          decision_record_id: duplicateDecisionId,
          created_by: ctx.principal.id,
          match_reasons: matchReasons.get(existingId) ?? ['MOBILE'],
        })),
      );
    }
    // P4-03: the internal dedupe answer, kept with the lead (the lender case's dedupe view lists it). Ids and reasons only.
    if (duplicateFlag !== 'NONE' && this.deps.repository.insertDedupeResult) {
      const ids = [...new Set(duplicateCandidateIds)];
      await this.deps.repository.insertDedupeResult(tx, {
        id: this.nextId('ddr'),
        tenant_id: tenantId,
        subject_type: 'LEAD',
        subject_id: leadId,
        match_reasons: DEDUPE_REASONS.filter((r) =>
          ids.some((id) => (matchReasons.get(id) ?? ['MOBILE']).includes(r)),
        ),
        matched_ids: ids,
        checked_at: now,
        recorded_by: ctx.principal.id,
      });
    }

    // 2. Insert Consent Record
    const consentId = this.nextId('cnst');
    await this.deps.repository.insertConsentRecord(tx, {
      id: consentId,
      tenant_id: tenantId,
      subject_type: 'LEAD',
      subject_id: leadId,
      purpose: input.consent.purpose,
      purpose_target: input.consent.purposeTarget ?? null,
      notice_version: input.consent.noticeVersion.toUpperCase(),
      channel: input.consent.channel,
      evidence_ref: input.consent.evidenceRef ?? null,
      captured_by: ctx.principal.id,
      captured_at: now,
      status: 'ACTIVE',
      created_at: now,
    });

    // 3. Insert Initial Lead Status History
    await this.deps.repository.insertLeadStatusHistory(tx, {
      id: this.nextId('lsh'),
      tenant_id: tenantId,
      lead_id: leadId,
      from_state: null,
      to_state: 'NEW',
      transition_code: 'CREATE',
      reason_code: null,
      actor: ctx.principal.id,
      occurred_at: now,
    });

    // 4. Outbox events
    await this.deps.repository.insertOutboxEvent(tx, {
      id: this.nextId('evt'),
      tenant_id: tenantId,
      event_type: 'lead.created',
      event_version: 1,
      subject_type: 'LEAD',
      subject_id: leadId,
      payload: {
        leadId,
        branchId: input.branchId,
        productCategory: input.productCategory,
        ownerUserId,
        ownerQueueId,
        // Who created it: the notification subscriber does not tell a person about a lead they created for themselves.
        createdByUserId: ctx.principal.id,
      },
      correlation_id: ctx.correlationId,
      chain_depth: 0,
      created_at: now,
    });

    await this.deps.repository.insertOutboxEvent(tx, {
      id: this.nextId('evt'),
      tenant_id: tenantId,
      event_type: 'consent.granted',
      event_version: 1,
      subject_type: 'LEAD',
      subject_id: leadId,
      payload: { consentId, purpose: input.consent.purpose },
      correlation_id: ctx.correlationId,
      chain_depth: 0,
      created_at: now,
    });

    if (duplicateFlag !== 'NONE') {
      await this.deps.repository.insertOutboxEvent(tx, {
        id: this.nextId('evt'),
        tenant_id: tenantId,
        event_type: 'lead.duplicate_flagged',
        event_version: 1,
        subject_type: 'LEAD',
        subject_id: leadId,
        payload: {
          leadId,
          duplicateFlag,
          candidateIds: duplicateCandidateIds,
          matchReasons: DEDUPE_REASONS.filter((r) => [...matchReasons.values()].some((rs) => rs.includes(r))),
        },
        correlation_id: ctx.correlationId,
        chain_depth: 0,
        created_at: now,
      });
    }

    // 5. Audit event
    const resource = this.toResource(leadRow);
    await this.deps.repository.insertAuditEvent(tx, {
      id: this.nextId('aud'),
      tenant_id: tenantId,
      actor_type: ctx.principal.kind,
      actor_id: ctx.principal.id,
      action: 'lead.created',
      entity_type: 'lead',
      entity_id: leadId,
      after: resource as unknown as Record<string, unknown>,
      correlation_id: ctx.correlationId,
      occurred_at: now,
    });

    // 5b. First contact task generation (TASK-110 / Workflow A), in the same transaction as the lead.
    if (this.deps.taskPort && (await this.canOwnTasks(tx, leadRow))) {
      await this.deps.taskPort.createTask(tx, ctx, {
        type: 'CALL',
        title: `First contact: ${leadRow.full_name}`,
        owner: leadRow.owner_user_id
          ? { userId: leadRow.owner_user_id }
          : { queueId: leadRow.owner_queue_id! },
        linked: {
          type: 'LEAD',
          id: leadId,
          branchId: leadRow.branch_id,
        },
        priority: 'MEDIUM',
        slaClass: 'CUSTOMER_FIRST_CONTACT',
        idempotencyKey: `lead_${leadId}:first-contact`,
      });
    }

    // 6. Save Idempotency
    await this.deps.repository.saveIdempotency(tx, {
      tenant_id: tenantId,
      principal_id: ctx.principal.id,
      key: idempotencyKey,
      method: 'POST',
      path: '/v1/leads',
      request_hash: hash,
      status: 'COMPLETED',
      response_status: 201,
      response_body: resource as unknown as Record<string, unknown>,
      resource_ref: leadId,
      created_at: now,
      expires_at: new Date(now.getTime() + 86400000),
    });

    return { resource, etag: '"0"', isReplayed: false };
  }

  /**
   * API-LEAD-002: List Leads
   */
  async listLeads(
    tx: Tx,
    ctx: RequestContext,
    query: LeadListQuery,
  ): Promise<{ data: MaskedLeadResource[]; meta: { nextCursor: string | null; limit: number } }> {
    requirePermission(ctx, 'lead.read');
    const scope = getScopeFilter(ctx, 'lead.read');

    const stateFilter = query['filter[state]'] ?? query.state;
    const ownerFilter = query['filter[ownerUserId]'] ?? query.ownerUserId;
    const branchFilter = query['filter[branchId]'] ?? query.branchId;

    const result = await this.deps.repository.listLeads(tx, {
      tenantId: ctx.principal.tenantId,
      state: stateFilter,
      ownerUserId: ownerFilter,
      branchId: branchFilter,
      allowedBranchIds: scope.branchIds,
      allowedTeamUserIds: scope.teamUserIds,
      allowedOwnUserId: scope.ownUserId,
      allowedQueueIds: scope.queueIds,
      isTenantWide: scope.isTenantWide,
      limit: query.limit,
      cursor: query.cursor,
      sort: query.sort,
    });

    return {
      data: result.leads.map((l) => this.toResource(l)),
      meta: {
        nextCursor: result.nextCursor,
        limit: query.limit,
      },
    };
  }

  /**
   * API-LEAD-003: Get Lead Detail
   */
  async getLead(
    tx: Tx,
    ctx: RequestContext,
    id: string,
  ): Promise<{ resource: MaskedLeadResource; etag: string }> {
    const lead = await this.deps.repository.findLeadById(tx, ctx.principal.tenantId, id);
    requireLeadAccess(ctx, 'lead.read', lead);

    return {
      resource: this.toResource(lead),
      etag: `"${lead.lock_version}"`,
    };
  }

  /**
   * GET /v1/leads/{id}/consents (Step 6, 2026-12-08): the consents recorded for a lead, newest first, as GET /v1/customers/{id}/consents
   * lists a customer's. The verification screen picks a lead's VERIFICATION_CHECK consent from this list instead of a typed id. Needs
   * lead.read and the lead in the caller's scope (an unknown or out-of-scope lead is 404).
   */
  async listLeadConsents(tx: Tx, ctx: RequestContext, id: string): Promise<{ data: ConsentResource[] }> {
    const lead = await this.deps.repository.findLeadById(tx, ctx.principal.tenantId, id);
    requireLeadAccess(ctx, 'lead.read', lead);
    const rows = await this.deps.repository.listConsentsBySubject(
      tx,
      ctx.principal.tenantId,
      'LEAD',
      lead.id,
    );
    return {
      data: rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        subjectType: r.subject_type,
        subjectId: r.subject_id,
        purpose: r.purpose,
        purposeTarget: r.purpose_target,
        noticeVersion: r.notice_version,
        channel: r.channel as ConsentResource['channel'],
        evidenceRef: r.evidence_ref,
        capturedBy: r.captured_by,
        capturedAt: new Date(r.captured_at).toISOString(),
        status: r.status,
        withdrawnAt: r.withdrawn_at ? new Date(r.withdrawn_at).toISOString() : null,
        withdrawnBy: r.withdrawn_by ?? null,
        withdrawalReason: r.withdrawal_reason ?? null,
        expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
        createdAt: new Date(r.created_at ?? r.captured_at).toISOString(),
      })) as ConsentResource[],
    };
  }

  /**
   * API-LEAD-004: Update Lead (PATCH)
   */
  async updateLead(
    tx: Tx,
    ctx: RequestContext,
    id: string,
    ifMatch: string,
    input: UpdateLeadInput,
  ): Promise<{ resource: MaskedLeadResource; etag: string }> {
    const lead = await this.deps.repository.findLeadByIdForUpdate(tx, ctx.principal.tenantId, id);
    requireLeadAccess(ctx, 'lead.update', lead);

    // ETag concurrency check
    const expectedLockVersion = parseLockVersion(ifMatch);
    if (expectedLockVersion !== lead.lock_version) {
      throw AppError.of('VERSION_CONFLICT', 'Resource has been modified (ETag mismatch).');
    }

    // Validations & S3 protection
    if (input.fullName !== undefined) assertNoS3Data(input.fullName, 'fullName');
    const emailNorm = input.email !== undefined ? normalizeEmail(input.email) : undefined;
    const emailHash = emailNorm ? computeEmailHash(ctx.principal.tenantId, emailNorm) : undefined;
    const pincode = input.pincode !== undefined ? validatePincode(input.pincode) : undefined;
    // Only a changed pincode is checked, so an old lead saved before the check still saves when its pincode is left as it is.
    if (pincode && pincode !== lead.pincode)
      await assertKnownPincode(this.deps.pincodeDirectory, tx, pincode);

    const updates: Partial<LeadRow> = {
      updated_by: ctx.principal.id,
    };
    if (input.fullName !== undefined) updates.full_name = input.fullName.trim();
    if (emailNorm !== undefined) {
      updates.email = emailNorm;
      updates.email_hash = emailHash;
    }
    if (input.indicativeAmount !== undefined) {
      updates.indicative_amount = input.indicativeAmount?.amount ?? null;
      if (input.indicativeAmount?.currency) updates.amount_currency = input.indicativeAmount.currency;
    }
    if (pincode !== undefined) updates.pincode = pincode;
    if (input.preferredLanguage !== undefined) updates.preferred_language = input.preferredLanguage;
    if (input.birthYear !== undefined) updates.birth_year = checkBirthYear(input.birthYear, ctx.now);
    if (input.priority !== undefined) updates.priority = input.priority;
    if (input.tags !== undefined) updates.tags = input.tags;
    if (input.nextFollowUpAt !== undefined) {
      updates.next_follow_up_at = input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null;
    }
    if (input.qualApplicantType !== undefined) updates.qual_applicant_type = input.qualApplicantType;
    if (input.qualRequestedAmount !== undefined) {
      updates.qual_requested_amount = input.qualRequestedAmount?.amount ?? null;
    }
    if (input.qualTenureMonths !== undefined) updates.qual_tenure_months = input.qualTenureMonths;
    if (input.qualPurposeCode !== undefined) updates.qual_purpose_code = input.qualPurposeCode;

    // P4-01: the enquiry outcome, with its reason (NOT_INTERESTED) or follow-up time (FOLLOW_UP).
    const enquiry = await this.enquiryUpdates(tx, ctx, lead, input);
    Object.assign(updates, enquiry.updates);

    const updated = await this.deps.repository.updateLead(
      tx,
      ctx.principal.tenantId,
      id,
      expectedLockVersion,
      updates,
    );
    if (!updated) {
      throw AppError.of('VERSION_CONFLICT', 'Failed to update lead due to concurrent modification.');
    }

    if (input.enquiryOutcome !== undefined) {
      await this.recordEnquiry(tx, ctx, lead, updated, {
        outcome: input.enquiryOutcome,
        reason: enquiry.reason,
        nextFollowUpAt: input.enquiryOutcome === 'FOLLOW_UP' ? (updated.next_follow_up_at ?? null) : null,
        note: input.enquiryNote ?? null,
        source: 'LEAD_UPDATE',
      });
    }

    const resource = this.toResource(updated);
    await this.deps.repository.insertAuditEvent(tx, {
      id: this.nextId('aud'),
      tenant_id: ctx.principal.tenantId,
      actor_type: ctx.principal.kind,
      actor_id: ctx.principal.id,
      action: 'lead.updated',
      entity_type: 'lead',
      entity_id: id,
      after: resource as unknown as Record<string, unknown>,
      correlation_id: ctx.correlationId,
      occurred_at: ctx.now,
    });

    return { resource, etag: `"${updated.lock_version}"` };
  }

  /**
   * P4-01: checks an enquiry outcome on a lead update and returns the columns it sets. A reason or note without an outcome is
   * refused; NOT_INTERESTED needs an active NOT_INTERESTED reason; INTERESTED and FOLLOW_UP clear the reason; FOLLOW_UP needs a
   * future nextFollowUpAt in the same request. Only an open lead takes an outcome.
   */
  private async enquiryUpdates(
    tx: Tx,
    ctx: RequestContext,
    lead: LeadRow,
    input: UpdateLeadInput,
  ): Promise<{ updates: Partial<LeadRow>; reason: ReasonRow | null }> {
    const outcome = input.enquiryOutcome;
    if (outcome === undefined) {
      if (input.reasonId !== undefined || input.enquiryNote !== undefined) {
        throw AppError.of('VALIDATION_ERROR', 'A reason or note is recorded with an enquiry outcome.', [
          { field: 'enquiryOutcome', issue: 'REQUIRED' },
        ]);
      }
      return { updates: {}, reason: null };
    }
    if (!ENQUIRY_OPEN_STATES.includes(lead.state)) {
      throw AppError.of('INVALID_STATE', `A ${lead.state} lead takes no enquiry outcome.`, [
        { field: 'state', issue: 'LEAD_NOT_OPEN' },
      ]);
    }
    let reason: ReasonRow | null = null;
    if (outcome === 'NOT_INTERESTED') {
      if (!input.reasonId) {
        throw AppError.of('VALIDATION_ERROR', 'Choose why the customer is not interested.', [
          { field: 'reasonId', issue: 'REQUIRED' },
        ]);
      }
      reason = await pickReason(
        this.deps.repository,
        tx,
        ctx,
        input.reasonId,
        ['NOT_INTERESTED'],
        'reasonId',
        lead.reason_id ?? null,
      );
    } else if (input.reasonId) {
      throw AppError.of('VALIDATION_ERROR', 'A reason is recorded only with Not interested.', [
        { field: 'reasonId', issue: 'NOT_ALLOWED' },
      ]);
    }
    if (outcome === 'FOLLOW_UP') {
      if (!input.nextFollowUpAt) {
        throw AppError.of('VALIDATION_ERROR', 'A follow-up needs a date and time.', [
          { field: 'nextFollowUpAt', issue: 'REQUIRED' },
        ]);
      }
      assertFollowUpTime(new Date(input.nextFollowUpAt), ctx.now);
    }
    return { updates: { enquiry_outcome: outcome, reason_id: reason?.id ?? null }, reason };
  }

  /**
   * P4-01: appends the follow-up thread row and the lead.enquiry_recorded event (no personal data), in the caller's transaction.
   * A FOLLOW_UP from the lead form also creates one FOLLOW_UP task for the lead owner, due at the follow-up time; its idempotency
   * key carries the lead version, so a retried request creates one task.
   */
  async recordEnquiry(
    tx: Tx,
    ctx: RequestContext,
    before: LeadRow,
    after: LeadRow,
    entry: {
      outcome: 'INTERESTED' | 'NOT_INTERESTED' | 'FOLLOW_UP' | 'DISQUALIFIED';
      reason: ReasonRow | null;
      nextFollowUpAt: Date | null;
      note: string | null;
      source: 'LEAD_UPDATE' | 'CALL_OUTCOME' | 'TRANSITION';
      activityId?: string | null;
    },
  ): Promise<string> {
    const id = this.nextId('leh');
    const nextFollowUpAt = entry.nextFollowUpAt ? new Date(entry.nextFollowUpAt) : null;
    await this.deps.repository.insertEnquiryHistory(tx, {
      id,
      tenant_id: ctx.principal.tenantId,
      lead_id: after.id,
      outcome: entry.outcome,
      reason_id: entry.reason?.id ?? null,
      next_follow_up_at: nextFollowUpAt,
      note: entry.note,
      source: entry.source,
      activity_id: entry.activityId ?? null,
      actor: ctx.principal.id,
      occurred_at: ctx.now,
    });
    let followUpTaskId: string | null = null;
    if (
      entry.source === 'LEAD_UPDATE' &&
      entry.outcome === 'FOLLOW_UP' &&
      nextFollowUpAt &&
      this.deps.taskPort
    ) {
      const task = await this.deps.taskPort.createTask(tx, ctx, {
        type: 'FOLLOW_UP',
        title: `Follow up: ${after.full_name}`,
        owner: { userId: after.owner_user_id ?? ctx.principal.id },
        linked: { type: 'LEAD', id: after.id, branchId: after.branch_id },
        priority: after.priority,
        dueAt: nextFollowUpAt.toISOString(),
        idempotencyKey: `lead_${after.id}:enquiry-follow-up:v${before.lock_version}`,
      });
      followUpTaskId = task.taskId;
    }
    await this.deps.repository.insertOutboxEvent(tx, {
      id: this.nextId('evt'),
      tenant_id: ctx.principal.tenantId,
      event_type: 'lead.enquiry_recorded',
      event_version: 1,
      subject_type: 'LEAD',
      subject_id: after.id,
      payload: {
        leadId: after.id,
        entryId: id,
        outcome: entry.outcome,
        reasonId: entry.reason?.id ?? null,
        reasonType: entry.reason?.reason_type ?? null,
        reasonCode: entry.reason?.code ?? null,
        source: entry.source,
        followUpTaskId,
      },
      correlation_id: ctx.correlationId,
      chain_depth: 0,
      created_at: ctx.now,
    });
    return id;
  }

  /** API-LEAD-018: the lead's follow-up thread, newest first (lead.read on the lead). */
  async listEnquiryHistory(tx: Tx, ctx: RequestContext, id: string, limit: number) {
    const lead = await this.deps.repository.findLeadById(tx, ctx.principal.tenantId, id);
    requireLeadAccess(ctx, 'lead.read', lead);
    return this.deps.repository.listEnquiryHistory(tx, ctx.principal.tenantId, id, limit);
  }

  /**
   * API-LEAD-005: State Transition
   */
  async transitionLead(
    tx: Tx,
    ctx: RequestContext,
    id: string,
    ifMatch: string,
    idempotencyKey: string,
    input: LeadTransitionInput,
  ): Promise<{ resource: MaskedLeadResource; etag: string; isReplayed: boolean }> {
    const tenantId = ctx.principal.tenantId;
    const hash = requestHash({
      key: idempotencyKey,
      method: 'POST',
      path: `/v1/leads/${id}/transitions`,
      body: input,
    });

    // Idempotency check
    const existingIdem = await this.deps.repository.getIdempotency(
      tx,
      tenantId,
      ctx.principal.id,
      idempotencyKey,
    );
    if (existingIdem && existingIdem.status === 'COMPLETED' && existingIdem.response_body) {
      if (existingIdem.request_hash && existingIdem.request_hash !== hash) {
        throw AppError.of('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request.');
      }
      return {
        resource: existingIdem.response_body as unknown as MaskedLeadResource,
        etag: `"${existingIdem.response_body.lockVersion}"`,
        isReplayed: true,
      };
    }
    if (existingIdem && existingIdem.status === 'IN_PROGRESS') {
      throw AppError.of('IDEMPOTENCY_IN_PROGRESS', 'Transition request is in progress.');
    }

    const lead = await this.deps.repository.findLeadByIdForUpdate(tx, tenantId, id);
    if (!lead) {
      throw AppError.of('NOT_FOUND', 'Lead not found');
    }

    // P4-01: a reason picked from the tenant's lists, for Disqualify only. The lead.disqualification_reason (fixed list since
    // 0003) is derived from it unless the caller names one.
    let reason: ReasonRow | null = null;
    if (input.reasonId !== undefined) {
      if (input.transitionCode !== 'T-LEAD-05') {
        throw AppError.of(
          'VALIDATION_ERROR',
          'A reason from the reason lists goes only with Disqualify (T-LEAD-05).',
          [{ field: 'reasonId', issue: 'NOT_ALLOWED' }],
        );
      }
      requireLeadAccess(ctx, 'lead.qualify', lead);
      reason = await pickReason(
        this.deps.repository,
        tx,
        ctx,
        input.reasonId,
        DISQUALIFY_REASON_TYPES,
        'reasonId',
        lead.reason_id ?? null,
      );
    }
    const effectiveInput: LeadTransitionInput = reason
      ? {
          ...input,
          disqualificationReason:
            input.disqualificationReason ??
            coarseDisqualificationReason(
              reason.reason_type as 'DISQUALIFIED' | 'NOT_INTERESTED',
              reason.code,
            ),
        }
      : input;

    // Validate transition & retrieve required permission
    const outcome = validateLeadTransition(lead, effectiveInput);
    requireLeadAccess(ctx, outcome.requiredPermission, lead);
    if (reason) {
      outcome.updates.reason_id = reason.id;
      if (reason.reason_type === 'NOT_INTERESTED') outcome.updates.enquiry_outcome = 'NOT_INTERESTED';
    }
    // Reopening clears the loss reason with the disqualification (the thread keeps it). Written only when set, so a database
    // without migration 0113 still reopens.
    if (outcome.transitionCode === 'T-LEAD-06' && (lead.reason_id || lead.enquiry_outcome)) {
      outcome.updates.reason_id = null;
      outcome.updates.enquiry_outcome = null;
    }

    // ETag concurrency check
    const expectedLockVersion = parseLockVersion(ifMatch);
    if (expectedLockVersion !== lead.lock_version) {
      throw AppError.of('VERSION_CONFLICT', 'Resource has been modified (ETag mismatch).');
    }

    const updated = await this.deps.repository.updateLead(tx, tenantId, id, expectedLockVersion, {
      ...outcome.updates,
      updated_by: ctx.principal.id,
    });
    if (!updated) {
      throw AppError.of('VERSION_CONFLICT', 'Concurrent modification during transition.');
    }

    const now = ctx.now;

    // Append lead_status_history
    await this.deps.repository.insertLeadStatusHistory(tx, {
      id: this.nextId('lsh'),
      tenant_id: tenantId,
      lead_id: id,
      from_state: lead.state,
      to_state: outcome.targetState,
      transition_code: outcome.transitionCode,
      reason_code: reason?.code ?? input.reasonCode ?? effectiveInput.disqualificationReason ?? null,
      actor: ctx.principal.id,
      occurred_at: now,
    });
    if (reason) {
      await this.recordEnquiry(tx, ctx, lead, updated, {
        outcome: 'DISQUALIFIED',
        reason,
        nextFollowUpAt: null,
        note: null,
        source: 'TRANSITION',
      });
    }

    // A disqualified or archived lead has no work left: the owner's open tasks on it (the automatic first contact, callbacks) are
    // cancelled with the reason, in this transaction, instead of staying on their list (manual test report 2026-12-02, DEF-05).
    // Other people's tasks on the lead are left alone, as in the telecalling handover. Reopening does not bring them back.
    if (
      (outcome.targetState === 'DISQUALIFIED' || outcome.targetState === 'ARCHIVED') &&
      this.deps.taskPort?.cancelOpenTasks
    ) {
      await this.deps.taskPort.cancelOpenTasks(tx, ctx, {
        linked: { type: 'LEAD', id },
        owners: {
          userIds: lead.owner_user_id ? [lead.owner_user_id] : [],
          queueIds: lead.owner_queue_id ? [lead.owner_queue_id] : [],
        },
        reason: outcome.targetState === 'DISQUALIFIED' ? 'Lead disqualified' : 'Lead archived',
      });
    }

    // Outbox event
    await this.deps.repository.insertOutboxEvent(tx, {
      id: this.nextId('evt'),
      tenant_id: tenantId,
      event_type: 'lead.state_changed',
      event_version: 1,
      subject_type: 'LEAD',
      subject_id: id,
      payload: {
        leadId: id,
        fromState: lead.state,
        toState: outcome.targetState,
        transitionCode: outcome.transitionCode,
      },
      correlation_id: ctx.correlationId,
      chain_depth: 0,
      created_at: now,
    });

    // Audit event
    const resource = this.toResource(updated);
    await this.deps.repository.insertAuditEvent(tx, {
      id: this.nextId('aud'),
      tenant_id: tenantId,
      actor_type: ctx.principal.kind,
      actor_id: ctx.principal.id,
      action: 'lead.state_changed',
      entity_type: 'lead',
      entity_id: id,
      after: resource as unknown as Record<string, unknown>,
      correlation_id: ctx.correlationId,
      occurred_at: now,
    });

    // Save idempotency
    await this.deps.repository.saveIdempotency(tx, {
      tenant_id: tenantId,
      principal_id: ctx.principal.id,
      key: idempotencyKey,
      method: 'POST',
      path: `/v1/leads/${id}/transitions`,
      request_hash: hash,
      status: 'COMPLETED',
      response_status: 200,
      response_body: resource as unknown as Record<string, unknown>,
      resource_ref: id,
      created_at: now,
      expires_at: new Date(now.getTime() + 86400000),
    });

    return { resource, etag: `"${updated.lock_version}"`, isReplayed: false };
  }

  /**
   * API-LEAD-006: Lead Assignment
   */
  async assignLead(
    tx: Tx,
    ctx: RequestContext,
    id: string,
    ifMatch: string,
    idempotencyKey: string,
    input: AssignLeadInput,
  ): Promise<{ resource: MaskedLeadResource; etag: string; isReplayed: boolean }> {
    const tenantId = ctx.principal.tenantId;
    const hash = requestHash({
      key: idempotencyKey,
      method: 'POST',
      path: `/v1/leads/${id}/assignments`,
      body: input,
    });

    // Idempotency check
    const existingIdem = await this.deps.repository.getIdempotency(
      tx,
      tenantId,
      ctx.principal.id,
      idempotencyKey,
    );
    if (existingIdem && existingIdem.status === 'COMPLETED' && existingIdem.response_body) {
      if (existingIdem.request_hash && existingIdem.request_hash !== hash) {
        throw AppError.of('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request.');
      }
      return {
        resource: existingIdem.response_body as unknown as MaskedLeadResource,
        etag: `"${existingIdem.response_body.lockVersion}"`,
        isReplayed: true,
      };
    }
    if (existingIdem && existingIdem.status === 'IN_PROGRESS') {
      throw AppError.of('IDEMPOTENCY_IN_PROGRESS', 'Assignment request is in progress.');
    }

    requirePermission(ctx, 'lead.assign');

    const lead = await this.deps.repository.findLeadByIdForUpdate(tx, tenantId, id);
    requireLeadAccess(ctx, 'lead.assign', lead);

    // ETag check
    const expectedLockVersion = parseLockVersion(ifMatch);
    if (expectedLockVersion !== lead.lock_version) {
      throw AppError.of('VERSION_CONFLICT', 'Resource has been modified (ETag mismatch).');
    }

    // Validate assignee if directory port exists
    if (input.toUserId && this.deps.userDirectoryPort) {
      const dirUser = await this.deps.userDirectoryPort.getUser(tx, input.toUserId);
      // A partner portal login (user_type CONNECTOR) never owns a lead, whatever its branch.
      if (
        !dirUser ||
        dirUser.status !== 'ACTIVE' ||
        (dirUser.userType ?? 'STAFF') !== 'STAFF' ||
        !dirUser.branchIds.includes(lead.branch_id)
      ) {
        throw AppError.of(
          'INVALID_ASSIGNEE',
          `User ${input.toUserId} cannot own leads in branch ${lead.branch_id}`,
        );
      }
    }
    if (input.toQueueId && this.deps.userDirectoryPort) {
      const queue = await this.deps.userDirectoryPort.getQueue(tx, input.toQueueId);
      if (!queue || !queue.active) {
        throw AppError.of('INVALID_ASSIGNEE', `Queue ${input.toQueueId} is invalid or inactive`);
      }
    }

    const updated = await this.deps.repository.updateLead(tx, tenantId, id, expectedLockVersion, {
      owner_user_id: input.toUserId ?? null,
      owner_queue_id: input.toQueueId ?? null,
      updated_by: ctx.principal.id,
    });
    if (!updated) {
      throw AppError.of('VERSION_CONFLICT', 'Concurrent modification during assignment.');
    }

    const now = ctx.now;

    // Append lead_assignment
    await this.deps.repository.insertLeadAssignment(tx, {
      id: this.nextId('asg'),
      tenant_id: tenantId,
      lead_id: id,
      from_user_id: lead.owner_user_id,
      from_queue_id: lead.owner_queue_id,
      to_user_id: input.toUserId ?? null,
      to_queue_id: input.toQueueId ?? null,
      reason_code: input.reasonCode,
      actor: ctx.principal.id,
      assigned_at: now,
    });

    const isReassignment = lead.owner_user_id !== null || lead.owner_queue_id !== null;
    await this.deps.repository.insertOutboxEvent(tx, {
      id: this.nextId('evt'),
      tenant_id: tenantId,
      event_type: isReassignment ? 'lead.reassigned' : 'lead.assigned',
      event_version: 1,
      subject_type: 'LEAD',
      subject_id: id,
      payload: {
        leadId: id,
        toUserId: input.toUserId,
        toQueueId: input.toQueueId,
      },
      correlation_id: ctx.correlationId,
      chain_depth: 0,
      created_at: now,
    });

    const resource = this.toResource(updated);
    await this.deps.repository.insertAuditEvent(tx, {
      id: this.nextId('aud'),
      tenant_id: tenantId,
      actor_type: ctx.principal.kind,
      actor_id: ctx.principal.id,
      action: isReassignment ? 'lead.reassigned' : 'lead.assigned',
      entity_type: 'lead',
      entity_id: id,
      after: resource as unknown as Record<string, unknown>,
      correlation_id: ctx.correlationId,
      occurred_at: now,
    });

    await this.deps.repository.saveIdempotency(tx, {
      tenant_id: tenantId,
      principal_id: ctx.principal.id,
      key: idempotencyKey,
      method: 'POST',
      path: `/v1/leads/${id}/assignments`,
      request_hash: hash,
      status: 'COMPLETED',
      response_status: 200,
      response_body: resource as unknown as Record<string, unknown>,
      resource_ref: id,
      created_at: now,
      expires_at: new Date(now.getTime() + 86400000),
    });

    return { resource, etag: `"${updated.lock_version}"`, isReplayed: false };
  }

  async listAssignments(tx: Tx, ctx: RequestContext, leadId: string) {
    const tenantId = ctx.principal.tenantId;
    if (!tenantId) throw AppError.of('TENANT_CONTEXT_MISSING', 'Missing tenant context.');
    requirePermission(ctx, 'lead.read');
    const lead = await this.deps.repository.findLeadById(tx, tenantId, leadId);
    if (!lead) throw AppError.of('NOT_FOUND', `Lead ${leadId} not found.`);
    requireLeadAccess(ctx, 'lead.read', lead);
    const rows = await this.deps.repository.listAssignmentsByLeadId(tx, tenantId, leadId);
    return rows.map((r: LeadAssignmentRow) => ({
      id: r.id,
      leadId: r.lead_id,
      fromUserId: r.from_user_id,
      fromQueueId: r.from_queue_id,
      toUserId: r.to_user_id,
      toQueueId: r.to_queue_id,
      reasonCode: r.reason_code,
      actor: r.actor,
      assignedAt: r.assigned_at instanceof Date ? r.assigned_at.toISOString() : String(r.assigned_at),
    }));
  }

  /**
   * API-LEAD-007: Atomic Lead Conversion (TASK-110)
   */
  async convertLead(
    tx: Tx,
    ctx: RequestContext,
    id: string,
    ifMatch: string,
    idempotencyKey: string,
    input: ConvertLeadInput,
  ): Promise<{ result: LeadConversionResult; etag: string; isReplayed: boolean }> {
    const tenantId = ctx.principal.tenantId;
    const hash = requestHash({
      key: idempotencyKey,
      method: 'POST',
      path: `/v1/leads/${id}/conversion`,
      body: input,
    });

    // Idempotency check
    const existingIdem = await this.deps.repository.getIdempotency(
      tx,
      tenantId,
      ctx.principal.id,
      idempotencyKey,
    );
    if (existingIdem && existingIdem.status === 'COMPLETED' && existingIdem.response_body) {
      if (existingIdem.request_hash && existingIdem.request_hash !== hash) {
        throw AppError.of('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request.');
      }
      return {
        result: existingIdem.response_body as unknown as LeadConversionResult,
        etag: `"${existingIdem.response_body.lockVersion ?? 1}"`,
        isReplayed: true,
      };
    }
    if (existingIdem && existingIdem.status === 'IN_PROGRESS') {
      throw AppError.of('IDEMPOTENCY_IN_PROGRESS', 'Conversion request is in progress.');
    }

    requirePermission(ctx, 'application.create');

    const lead = await this.deps.repository.findLeadByIdForUpdate(tx, tenantId, id);
    requireLeadAccess(ctx, 'application.create', lead);

    // ETag check
    const expectedLockVersion = parseLockVersion(ifMatch);
    if (expectedLockVersion !== lead.lock_version) {
      throw AppError.of('VERSION_CONFLICT', 'Resource has been modified (ETag mismatch).');
    }

    // Lead must be in QUALIFIED state
    if (lead.state !== 'QUALIFIED') {
      throw AppError.of(
        'INVALID_STATE',
        `Lead is in '${lead.state}' state and cannot be converted. Only QUALIFIED leads can be converted.`,
      );
    }

    if (!lead.qual_applicant_type || !lead.qual_requested_amount) {
      throw AppError.of('VALIDATION_ERROR', 'Lead is missing qualification fields required for conversion.');
    }

    const now = ctx.now;
    let customerId = input.customerId;

    // 1. Customer resolution / creation
    if (customerId) {
      const existingCustomer = await this.deps.repository.findCustomerById(tx, tenantId, customerId);
      if (!existingCustomer) {
        throw AppError.of('NOT_FOUND', `Customer ${customerId} not found.`);
      }
    } else {
      customerId = this.nextId('cust');
      const partyType = lead.qual_applicant_type === 'NON_INDIVIDUAL' ? 'ENTITY' : 'INDIVIDUAL';

      await this.deps.repository.insertCustomer(tx, {
        id: customerId,
        tenant_id: tenantId,
        party_type: partyType,
        full_name: lead.full_name,
        home_branch_id: lead.branch_id,
        status: 'ACTIVE',
        lock_version: 0,
        created_at: now,
        created_by: ctx.principal.id,
        updated_at: now,
        updated_by: ctx.principal.id,
      });

      // Contact point: MOBILE
      await this.deps.repository.insertCustomerContactPoint(tx, {
        id: this.nextId('ccp'),
        tenant_id: tenantId,
        customer_id: customerId,
        kind: 'MOBILE',
        value: lead.mobile_e164,
        value_hash: lead.mobile_hash,
        is_primary: true,
        created_at: now,
        created_by: ctx.principal.id,
      });

      // TC-WF3-003 / TC-WF3-013: every converted customer gets a profile, carrying the monthly income entered at qualification,
      // so the income shows on the customer and feeds eligibility. Without it the income was lost at conversion.
      await this.deps.repository.insertCustomerProfile(tx, {
        tenant_id: tenantId,
        customer_id: customerId,
        monthly_income: lead.qual_monthly_income,
        created_at: now,
        created_by: ctx.principal.id,
      });

      // Contact point: EMAIL (if available)
      if (lead.email && lead.email_hash) {
        await this.deps.repository.insertCustomerContactPoint(tx, {
          id: this.nextId('ccp'),
          tenant_id: tenantId,
          customer_id: customerId,
          kind: 'EMAIL',
          value: lead.email,
          value_hash: lead.email_hash,
          is_primary: true,
          created_at: now,
          created_by: ctx.principal.id,
        });
      }

      // Clone active lead consents to customer (DPDP compliance)
      const leadConsents = await this.deps.repository.listConsentsBySubject(tx, tenantId, 'LEAD', lead.id);
      for (const lc of leadConsents) {
        if (lc.status === 'ACTIVE') {
          await this.deps.repository.insertConsentRecord(tx, {
            id: this.nextId('cnst'),
            tenant_id: tenantId,
            subject_type: 'CUSTOMER',
            subject_id: customerId,
            purpose: lc.purpose,
            purpose_target: lc.purpose_target,
            notice_version: lc.notice_version,
            channel: lc.channel,
            evidence_ref: lc.evidence_ref,
            captured_by: lc.captured_by,
            captured_at: lc.captured_at,
            status: 'ACTIVE',
            withdrawn_at: null,
            withdrawn_by: null,
            withdrawal_reason: null,
            expires_at: lc.expires_at,
            created_at: now,
          });
        }
      }
    }

    // 2. Application creation, through the applications module (Contracts §4.3). Leads never write loan_application rows.
    if (!this.deps.applicationPort) {
      throw AppError.of(
        'DEPENDENCY_UNAVAILABLE',
        'Applications cannot be created right now, so the lead was not converted.',
      );
    }
    const salesOwnerId = lead.owner_user_id ?? ctx.principal.id;
    const partyType = lead.qual_applicant_type === 'NON_INDIVIDUAL' ? 'ENTITY' : 'INDIVIDUAL';
    const appDraft = await this.deps.applicationPort.createDraftFromConversion(tx, ctx, {
      leadId: lead.id,
      customerId,
      branchId: lead.branch_id,
      partyType,
      productCategory: lead.product_category,
      requestedAmount: {
        amount: lead.qual_requested_amount,
        currency: lead.amount_currency,
      },
      tenureMonths: lead.qual_tenure_months ?? undefined,
      purposeCode: (lead.qual_purpose_code as 'PERSONAL_NEEDS' | 'OTHER') ?? undefined,
      applicantType: lead.qual_applicant_type,
      salesOwnerUserId: salesOwnerId,
    });
    const applicationId = appDraft.applicationId;

    // 3. Update Lead to CONVERTED
    const updatedLead = await this.deps.repository.updateLead(tx, tenantId, id, expectedLockVersion, {
      state: 'CONVERTED',
      customer_id: customerId,
      application_id: applicationId,
      updated_by: ctx.principal.id,
    });
    if (!updatedLead) {
      throw AppError.of('VERSION_CONFLICT', 'Concurrent modification during lead conversion.');
    }

    // 4. Append lead_status_history
    await this.deps.repository.insertLeadStatusHistory(tx, {
      id: this.nextId('lsh'),
      tenant_id: tenantId,
      lead_id: id,
      from_state: 'QUALIFIED',
      to_state: 'CONVERTED',
      transition_code: 'T-LEAD-07',
      reason_code: 'CONVERTED_TO_APPLICATION',
      actor: ctx.principal.id,
      occurred_at: now,
    });

    // 5. Outbox events
    await this.deps.repository.insertOutboxEvent(tx, {
      id: this.nextId('evt'),
      tenant_id: tenantId,
      event_type: 'lead.converted',
      event_version: 1,
      subject_type: 'LEAD',
      subject_id: id,
      payload: {
        leadId: id,
        customerId,
        applicationId,
      },
      correlation_id: ctx.correlationId,
      chain_depth: 0,
      created_at: now,
    });

    // 6. Audit event
    await this.deps.repository.insertAuditEvent(tx, {
      id: this.nextId('aud'),
      tenant_id: tenantId,
      actor_type: ctx.principal.kind,
      actor_id: ctx.principal.id,
      action: 'lead.converted',
      entity_type: 'lead',
      entity_id: id,
      after: {
        leadId: id,
        customerId,
        applicationId,
        state: 'CONVERTED',
      },
      correlation_id: ctx.correlationId,
      occurred_at: now,
    });

    const conversionResult: LeadConversionResult = {
      leadId: id,
      customerId,
      applicationId,
      status: 'CONVERTED',
    };

    // 7. Save Idempotency
    await this.deps.repository.saveIdempotency(tx, {
      tenant_id: tenantId,
      principal_id: ctx.principal.id,
      key: idempotencyKey,
      method: 'POST',
      path: `/v1/leads/${id}/conversion`,
      request_hash: hash,
      status: 'COMPLETED',
      response_status: 200,
      response_body: conversionResult as unknown as Record<string, unknown>,
      resource_ref: id,
      created_at: now,
      expires_at: new Date(now.getTime() + 86400000),
    });

    return {
      result: conversionResult,
      etag: `"${updatedLead.lock_version}"`,
      isReplayed: false,
    };
  }
}
