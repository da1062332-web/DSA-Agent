// apps/api/src/modules/crm/leads/repository.ts — owner: Dev 5 (ENT-020 persistence)
import { AppError, type DedupeMatchReason, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApplicantType, DuplicateFlag, LeadPriority, LeadState, ProductCategory } from './types';

export interface LeadRow {
  id: string;
  /** M-074: set with state ARCHIVED (T-LEAD-07), cleared on restore. */
  archived_at?: Date | null;
  /** M-074: the surviving lead once this one is MERGED (API-LEAD-009). */
  merged_into_id?: string | null;
  tenant_id: string;
  branch_id: string;
  full_name: string;
  mobile_e164: string;
  mobile_hash: Buffer;
  email: string | null;
  email_hash: Buffer | null;
  product_category: ProductCategory;
  indicative_amount: string | null;
  amount_currency: string;
  pincode: string | null;
  /** M-116 (P3-01): the customer's preferred language; absent on rows read before the column existed. */
  preferred_language?: string | null;
  /** M-113 (P4-01): INTERESTED, NOT_INTERESTED or FOLLOW_UP; absent on rows read before the column existed. */
  enquiry_outcome?: string | null;
  /** M-113 (P4-01): the reason_master row picked for NOT_INTERESTED or a disqualification. */
  reason_id?: string | null;
  /** M-114 (P4-02): 0-100 and its reasons; absent on rows read before the columns existed. Written only by lead-score.ts. */
  score?: number | null;
  score_reasons?: unknown;
  /** M-115 (P4-03): the year of birth a lead form may ask for; used only by the possible-duplicate match. */
  birth_year?: number | null;
  source: string;
  sub_source: string | null;
  campaign: string | null;
  utm: Record<string, unknown> | null;
  connector_id: string | null;
  referred_at: Date | null;
  state: LeadState;
  disqualification_reason: string | null;
  qual_applicant_type: ApplicantType | null;
  qual_requested_amount: string | null;
  qual_tenure_months: number | null;
  qual_purpose_code: string | null;
  /** TC-WF3-003 (M-161): monthly income entered at qualification. numeric(18,2) comes back as a string. */
  qual_monthly_income: string | null;
  owner_user_id: string | null;
  owner_queue_id: string | null;
  priority: LeadPriority;
  customer_id: string | null;
  application_id: string | null;
  duplicate_flag: DuplicateFlag;
  duplicate_candidate_ids: string[];
  last_duplicate_decision_id: string | null;
  last_routing_decision_id: string | null;
  contact_attempts: number;
  tags: string[];
  next_follow_up_at: Date | null;
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

export interface ConsentRecordRow {
  id: string;
  tenant_id: string;
  subject_type: 'LEAD' | 'CUSTOMER';
  subject_id: string;
  purpose: string;
  purpose_target: string | null;
  notice_version: string;
  channel: string;
  evidence_ref: string | null;
  captured_by: string;
  captured_at: Date;
  status: 'ACTIVE' | 'WITHDRAWN' | 'EXPIRED';
  withdrawn_at?: Date | null;
  withdrawn_by?: string | null;
  withdrawal_reason?: string | null;
  expires_at?: Date | null;
  created_at?: Date;
}

export interface LeadStatusHistoryRow {
  id: string;
  tenant_id: string;
  lead_id: string;
  from_state: string | null;
  to_state: string;
  transition_code: string;
  reason_code?: string | null;
  actor: string;
  activity_id?: string | null;
  decision_record_id?: string | null;
  occurred_at?: Date;
}

/** M-113 (P4-01): a tenant's reason (reason_master). */
export interface ReasonRow {
  id: string;
  tenant_id: string;
  reason_type: string;
  code: string;
  label: string;
  active: boolean;
  sort_order: number;
  lock_version: number;
  created_at: Date;
  updated_at: Date;
}

/** M-113 (P4-01): one row of a lead's follow-up thread (lead_enquiry_history). Append-only. */
export interface LeadEnquiryHistoryRow {
  id: string;
  tenant_id: string;
  lead_id: string;
  outcome: 'INTERESTED' | 'NOT_INTERESTED' | 'FOLLOW_UP' | 'DISQUALIFIED';
  reason_id: string | null;
  next_follow_up_at: Date | null;
  note: string | null;
  source: 'LEAD_UPDATE' | 'CALL_OUTCOME' | 'TRANSITION';
  activity_id: string | null;
  actor: string;
  occurred_at: Date;
}

/** A thread row with its reason, as the lead page shows it. */
export interface LeadEnquiryHistoryView extends LeadEnquiryHistoryRow {
  reason_type: string | null;
  reason_code: string | null;
  reason_label: string | null;
}

export interface LeadAssignmentRow {
  id: string;
  tenant_id: string;
  lead_id: string;
  from_user_id: string | null;
  from_queue_id: string | null;
  to_user_id: string | null;
  to_queue_id: string | null;
  reason_code: string;
  actor: string;
  decision_record_id?: string | null;
  assigned_at?: Date;
}

export interface CustomerRow {
  id: string;
  tenant_id: string;
  party_type: 'INDIVIDUAL' | 'ENTITY';
  full_name: string;
  home_branch_id: string;
  status: 'ACTIVE' | 'MERGED';
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

/** TC-WF3-003 / TC-WF3-013: the customer profile created at conversion, carrying the income captured at qualification. */
export interface CustomerProfileRow {
  tenant_id: string;
  customer_id: string;
  monthly_income: string | null;
  created_at: Date;
  created_by: string;
}

export interface CustomerContactPointRow {
  id: string;
  tenant_id: string;
  customer_id: string;
  kind: 'MOBILE' | 'EMAIL';
  value: string;
  value_hash: Buffer;
  is_primary: boolean;
  verified_at?: Date | null;
  created_at: Date;
  created_by: string;
}

export interface OutboxEventRow {
  id: string;
  tenant_id: string;
  event_type: string;
  event_version: number;
  subject_type: string;
  subject_id: string;
  payload: Record<string, unknown>;
  correlation_id: string;
  chain_depth: number;
  created_at: Date;
}

export interface AuditEventRow {
  id: string;
  tenant_id: string;
  actor_type: 'USER' | 'SERVICE';
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  after: Record<string, unknown>;
  correlation_id: string;
  occurred_at: Date;
}

export interface IdempotencyRow {
  tenant_id: string;
  principal_id: string;
  key: string;
  method: string;
  path: string;
  request_hash: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  response_status: number | null;
  response_body: Record<string, unknown> | null;
  resource_ref?: string | null;
  created_at: Date;
  expires_at: Date;
}

export interface ListLeadsParams {
  tenantId: string;
  state?: string;
  ownerUserId?: string;
  branchId?: string;
  allowedBranchIds?: string[];
  allowedTeamUserIds?: string[];
  allowedOwnUserId?: string | null;
  allowedQueueIds?: string[];
  isTenantWide?: boolean;
  limit: number;
  cursor?: string;
  /** P4-02: '-score' orders by score (unscored last), then newest. Only then is the score column read, so the default list works
   *  on a database without migration 0114. */
  sort?: '-createdAt' | '-score';
}

export interface LeadRepository {
  insertLead(tx: Tx, lead: LeadRow): Promise<void>;
  findLeadById(tx: Tx, tenantId: string, id: string): Promise<LeadRow | null>;
  findLeadByIdForUpdate(tx: Tx, tenantId: string, id: string): Promise<LeadRow | null>;
  findLeadsByMobileHash(tx: Tx, tenantId: string, mobileHashes: Buffer[]): Promise<LeadRow[]>;
  listLeads(tx: Tx, params: ListLeadsParams): Promise<{ leads: LeadRow[]; nextCursor: string | null }>;
  updateLead(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<LeadRow>,
  ): Promise<LeadRow | null>;
  insertConsentRecord(tx: Tx, consent: ConsentRecordRow): Promise<void>;
  listConsentsBySubject(
    tx: Tx,
    tenantId: string,
    subjectType: 'CUSTOMER' | 'LEAD',
    subjectId: string,
  ): Promise<ConsentRecordRow[]>;
  insertLeadStatusHistory(tx: Tx, history: LeadStatusHistoryRow): Promise<void>;
  insertLeadAssignment(tx: Tx, assignment: LeadAssignmentRow): Promise<void>;
  listAssignmentsByLeadId(tx: Tx, tenantId: string, leadId: string): Promise<LeadAssignmentRow[]>;
  insertCustomer(tx: Tx, customer: CustomerRow): Promise<void>;
  findCustomerById(tx: Tx, tenantId: string, id: string): Promise<CustomerRow | null>;
  insertCustomerContactPoint(tx: Tx, cp: CustomerContactPointRow): Promise<void>;
  insertCustomerProfile(tx: Tx, profile: CustomerProfileRow): Promise<void>;
  insertOutboxEvent(tx: Tx, event: OutboxEventRow): Promise<void>;
  insertAuditEvent(tx: Tx, audit: AuditEventRow): Promise<void>;
  getIdempotency(tx: Tx, tenantId: string, principalId: string, key: string): Promise<IdempotencyRow | null>;
  saveIdempotency(tx: Tx, row: IdempotencyRow): Promise<void>;
  /** SUB-LEAD.04: queue duplicate pairs for review (M-074). Optional: the in-memory test repository has no queue. */
  insertDuplicateReviews?(tx: Tx, rows: DuplicateReviewRow[]): Promise<void>;
  /** P4-03 (M-115): leads of the tenant with this e-mail hash, newest first (at most 10). */
  findLeadsByEmailHash?(tx: Tx, tenantId: string, emailHash: Buffer): Promise<LeadRow[]>;
  /** P4-03 (M-115): leads of the tenant with this pincode and year of birth, newest first (at most 200); the caller compares names. */
  findLeadsByPincodeAndBirthYear?(
    tx: Tx,
    tenantId: string,
    pincode: string,
    birthYear: number,
  ): Promise<LeadRow[]>;
  /** P4-03 (M-115): one internal dedupe answer (the CRM's own match). */
  insertDedupeResult?(tx: Tx, row: InternalDedupeResultRow): Promise<void>;
  /** P4-01 (M-113): a reason of this tenant, retired ones included; null when unknown here. */
  findReasonById(tx: Tx, tenantId: string, id: string): Promise<ReasonRow | null>;
  /** P4-01 (M-113): append one row to the lead's follow-up thread. */
  insertEnquiryHistory(tx: Tx, row: LeadEnquiryHistoryRow): Promise<void>;
  /** P4-01 (M-113): the lead's follow-up thread, newest first, with each row's reason. */
  listEnquiryHistory(
    tx: Tx,
    tenantId: string,
    leadId: string,
    limit: number,
  ): Promise<LeadEnquiryHistoryView[]>;
}

export interface DuplicateReviewRow {
  id: string;
  tenant_id: string;
  left_id: string;
  right_id: string;
  classification: 'POSSIBLE' | 'EXACT' | 'ATTRIBUTION_CONFLICT';
  decision_record_id: string | null;
  created_by: string;
  /** P4-03 (M-115): why the pair was flagged. */
  match_reasons: DedupeMatchReason[];
}

/** P4-03 (M-115): the CRM's own dedupe answer on a lead or customer: the ids it matched and why. */
export interface InternalDedupeResultRow {
  id: string;
  tenant_id: string;
  subject_type: 'LEAD' | 'CUSTOMER';
  subject_id: string;
  match_reasons: DedupeMatchReason[];
  matched_ids: string[];
  checked_at: Date;
  recorded_by: string;
}

/** Real SQL implementation of LeadRepository using Kysely SQL against PostgreSQL. */
export class SqlLeadRepository implements LeadRepository {
  async insertDuplicateReviews(tx: Tx, rows: DuplicateReviewRow[]): Promise<void> {
    for (const r of rows) {
      // One open review per pair, whichever lead came first; a pair already queued is left as it is.
      const pairHash = [r.left_id, r.right_id].sort().join(':');
      await sql`
        INSERT INTO duplicate_review (id, tenant_id, left_id, right_id, classification, pair_hash, decision_record_id,
                                      created_by, updated_by, match_reasons)
        VALUES (${r.id}, ${r.tenant_id}, ${r.left_id}, ${r.right_id}, ${r.classification}, ${pairHash},
                ${r.decision_record_id}, ${r.created_by}, ${r.created_by}, ${r.match_reasons}::text[])
        ON CONFLICT (tenant_id, pair_hash) WHERE status = 'OPEN' DO NOTHING
      `.execute(tx);
    }
  }

  async findLeadsByEmailHash(tx: Tx, tenantId: string, emailHash: Buffer): Promise<LeadRow[]> {
    const result = await sql<LeadRow>`
      SELECT * FROM lead WHERE tenant_id = ${tenantId} AND email_hash = ${emailHash} AND state <> 'MERGED'
       ORDER BY created_at DESC LIMIT 10`.execute(tx);
    return result.rows;
  }

  async findLeadsByPincodeAndBirthYear(
    tx: Tx,
    tenantId: string,
    pincode: string,
    birthYear: number,
  ): Promise<LeadRow[]> {
    // lead_dedupe_fuzzy_idx (M-115). The names are compared by the caller (normalisedNameKey), never in a log.
    const result = await sql<LeadRow>`
      SELECT * FROM lead
       WHERE tenant_id = ${tenantId} AND pincode = ${pincode} AND birth_year = ${birthYear} AND state <> 'MERGED'
       ORDER BY created_at DESC LIMIT 200`.execute(tx);
    return result.rows;
  }

  async insertDedupeResult(tx: Tx, r: InternalDedupeResultRow): Promise<void> {
    await sql`
      INSERT INTO dedupe_result (id, tenant_id, source, subject_type, subject_id, outcome, match_reasons, matched_ids, checked_at,
                                 recorded_by)
      VALUES (${r.id}, ${r.tenant_id}, 'INTERNAL', ${r.subject_type}, ${r.subject_id}, 'MATCH', ${r.match_reasons}::text[],
              ${r.matched_ids.slice(0, 20)}::text[], ${r.checked_at}, ${r.recorded_by})`.execute(tx);
  }

  async insertLead(tx: Tx, lead: LeadRow): Promise<void> {
    await sql`
      INSERT INTO lead (
        id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, email, email_hash,
        product_category, indicative_amount, amount_currency, pincode, source, sub_source,
        campaign, utm, connector_id, state, owner_user_id, owner_queue_id, priority,
        duplicate_flag, duplicate_candidate_ids, last_duplicate_decision_id, last_routing_decision_id,
        contact_attempts, tags, lock_version, created_at, created_by, updated_at, updated_by, preferred_language
        ${lead.birth_year != null ? sql`, birth_year` : sql``}
      ) VALUES (
        ${lead.id}, ${lead.tenant_id}, ${lead.branch_id}, ${lead.full_name}, ${lead.mobile_e164},
        ${lead.mobile_hash}, ${lead.email}, ${lead.email_hash}, ${lead.product_category},
        ${lead.indicative_amount}, ${lead.amount_currency}, ${lead.pincode}, ${lead.source},
        ${lead.sub_source}, ${lead.campaign}, ${lead.utm ? JSON.stringify(lead.utm) : null}::jsonb,
        ${lead.connector_id}, ${lead.state}, ${lead.owner_user_id}, ${lead.owner_queue_id},
        ${lead.priority}, ${lead.duplicate_flag}, ${lead.duplicate_candidate_ids},
        ${lead.last_duplicate_decision_id}, ${lead.last_routing_decision_id},
        ${lead.contact_attempts}, ${lead.tags}, ${lead.lock_version}, ${lead.created_at},
        ${lead.created_by}, ${lead.updated_at}, ${lead.updated_by}, ${lead.preferred_language ?? null}
        ${lead.birth_year != null ? sql`, ${lead.birth_year}` : sql``}
      )
    `.execute(tx);
  }

  async findLeadById(tx: Tx, tenantId: string, id: string): Promise<LeadRow | null> {
    const result = await sql<LeadRow>`
      SELECT * FROM lead WHERE tenant_id = ${tenantId} AND id = ${id}
    `.execute(tx);
    return result.rows[0] ?? null;
  }

  async findLeadByIdForUpdate(tx: Tx, tenantId: string, id: string): Promise<LeadRow | null> {
    const result = await sql<LeadRow>`
      SELECT * FROM lead WHERE tenant_id = ${tenantId} AND id = ${id} FOR UPDATE
    `.execute(tx);
    return result.rows[0] ?? null;
  }

  async findLeadsByMobileHash(tx: Tx, tenantId: string, mobileHashes: Buffer[]): Promise<LeadRow[]> {
    // The current hash, and the previous one when MOBILE_HMAC_SECRET_PREVIOUS is set (see mobileHashCandidates).
    const [current, previous = current] = mobileHashes;
    const result = await sql<LeadRow>`
      SELECT * FROM lead
      WHERE tenant_id = ${tenantId} AND (mobile_hash = ${current} OR mobile_hash = ${previous})
      ORDER BY created_at DESC
      LIMIT 10
    `.execute(tx);
    return result.rows;
  }

  async listLeads(tx: Tx, params: ListLeadsParams): Promise<{ leads: LeadRow[]; nextCursor: string | null }> {
    // Decoding cursor
    let cursorCreatedAt: string | null = null;
    let cursorId: string | null = null;
    let cursorScore = -1;
    const byScore = params.sort === '-score';
    if (params.cursor) {
      let decoded: { k?: unknown; id?: unknown; s?: unknown } | null = null;
      try {
        decoded = JSON.parse(Buffer.from(params.cursor, 'base64url').toString('utf8'));
      } catch {
        decoded = null;
      }
      if (
        !decoded ||
        typeof decoded.k !== 'string' ||
        typeof decoded.id !== 'string' ||
        (byScore && typeof decoded.s !== 'number')
      ) {
        // A malformed cursor is the caller's mistake: 422, never a silent restart at page one.
        throw AppError.of('VALIDATION_ERROR', 'Invalid pagination cursor', [
          { field: 'cursor', issue: 'INVALID_CURSOR' },
        ]);
      }
      cursorCreatedAt = decoded.k;
      cursorId = decoded.id;
      if (byScore) cursorScore = decoded.s as number;
    }

    const stateFilter = params.state ? params.state.split(',') : null;
    const fetchLimit = params.limit + 1;

    // Use parameterized query with dynamic scope conditions
    const query = sql<LeadRow>`
      SELECT * FROM lead
      WHERE tenant_id = ${params.tenantId}
      ${stateFilter ? sql`AND state = ANY(${stateFilter})` : sql``}
      ${params.ownerUserId ? sql`AND owner_user_id = ${params.ownerUserId}` : sql``}
      ${params.branchId ? sql`AND branch_id = ${params.branchId}` : sql``}
      ${
        !params.isTenantWide
          ? sql`AND (
              ${params.allowedBranchIds && params.allowedBranchIds.length > 0 ? sql`branch_id = ANY(${params.allowedBranchIds})` : sql`false`}
              OR ${params.allowedTeamUserIds && params.allowedTeamUserIds.length > 0 ? sql`owner_user_id = ANY(${params.allowedTeamUserIds})` : sql`false`}
              OR ${params.allowedOwnUserId ? sql`owner_user_id = ${params.allowedOwnUserId}` : sql`false`}
              OR ${params.allowedQueueIds && params.allowedQueueIds.length > 0 ? sql`owner_queue_id = ANY(${params.allowedQueueIds})` : sql`false`}
            )`
          : sql``
      }
      ${
        cursorCreatedAt && cursorId
          ? byScore
            ? sql`AND (coalesce(score, -1), created_at, id) < (${cursorScore}, ${new Date(cursorCreatedAt)}, ${cursorId})`
            : sql`AND (created_at, id) < (${new Date(cursorCreatedAt)}, ${cursorId})`
          : sql``
      }
      ${byScore ? sql`ORDER BY coalesce(score, -1) DESC, created_at DESC, id DESC` : sql`ORDER BY created_at DESC, id DESC`}
      LIMIT ${fetchLimit}
    `;

    const result = await query.execute(tx);
    const rows = result.rows;
    const hasMore = rows.length > params.limit;
    const leads = hasMore ? rows.slice(0, params.limit) : rows;

    let nextCursor: string | null = null;
    if (hasMore && leads.length > 0) {
      const last = leads[leads.length - 1]!;
      nextCursor = Buffer.from(
        JSON.stringify({
          k: new Date(last.created_at).toISOString(),
          id: last.id,
          ...(byScore ? { s: last.score ?? -1 } : {}),
        }),
      ).toString('base64url');
    }

    return { leads, nextCursor };
  }

  async updateLead(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<LeadRow>,
  ): Promise<LeadRow | null> {
    const existing = await this.findLeadByIdForUpdate(tx, tenantId, id);
    if (!existing) return null;
    if (existing.lock_version !== expectedLockVersion) {
      return null;
    }

    const nextLockVersion = existing.lock_version + 1;
    const now = new Date();

    await sql`
      UPDATE lead SET
        full_name = ${updates.full_name !== undefined ? updates.full_name : existing.full_name},
        email = ${updates.email !== undefined ? updates.email : existing.email},
        email_hash = ${updates.email_hash !== undefined ? updates.email_hash : existing.email_hash},
        indicative_amount = ${updates.indicative_amount !== undefined ? updates.indicative_amount : existing.indicative_amount},
        pincode = ${updates.pincode !== undefined ? updates.pincode : existing.pincode},
        preferred_language = ${updates.preferred_language !== undefined ? updates.preferred_language : (existing.preferred_language ?? null)},
        priority = ${updates.priority !== undefined ? updates.priority : existing.priority},
        state = ${updates.state !== undefined ? updates.state : existing.state},
        disqualification_reason = ${updates.disqualification_reason !== undefined ? updates.disqualification_reason : existing.disqualification_reason},
        qual_applicant_type = ${updates.qual_applicant_type !== undefined ? updates.qual_applicant_type : existing.qual_applicant_type},
        qual_requested_amount = ${updates.qual_requested_amount !== undefined ? updates.qual_requested_amount : existing.qual_requested_amount},
        qual_tenure_months = ${updates.qual_tenure_months !== undefined ? updates.qual_tenure_months : existing.qual_tenure_months},
        qual_purpose_code = ${updates.qual_purpose_code !== undefined ? updates.qual_purpose_code : existing.qual_purpose_code},
        qual_monthly_income = ${updates.qual_monthly_income !== undefined ? updates.qual_monthly_income : existing.qual_monthly_income},
        owner_user_id = ${updates.owner_user_id !== undefined ? updates.owner_user_id : existing.owner_user_id},
        owner_queue_id = ${updates.owner_queue_id !== undefined ? updates.owner_queue_id : existing.owner_queue_id},
        customer_id = ${updates.customer_id !== undefined ? updates.customer_id : existing.customer_id},
        application_id = ${updates.application_id !== undefined ? updates.application_id : existing.application_id},
        duplicate_flag = ${updates.duplicate_flag !== undefined ? updates.duplicate_flag : existing.duplicate_flag},
        duplicate_candidate_ids = ${updates.duplicate_candidate_ids !== undefined ? updates.duplicate_candidate_ids : existing.duplicate_candidate_ids},
        contact_attempts = ${updates.contact_attempts !== undefined ? updates.contact_attempts : existing.contact_attempts},
        tags = ${updates.tags !== undefined ? updates.tags : existing.tags},
        next_follow_up_at = ${updates.next_follow_up_at !== undefined ? updates.next_follow_up_at : existing.next_follow_up_at},
        archived_at = ${updates.archived_at !== undefined ? updates.archived_at : (existing.archived_at ?? null)},
        merged_into_id = ${updates.merged_into_id !== undefined ? updates.merged_into_id : (existing.merged_into_id ?? null)},
        ${
          // M-113 columns are written only when the change sets them, so every other lead update still works on a database
          // where migration 0113 is not applied yet.
          updates.enquiry_outcome !== undefined ? sql`enquiry_outcome = ${updates.enquiry_outcome},` : sql``
        }
        ${updates.reason_id !== undefined ? sql`reason_id = ${updates.reason_id},` : sql``}
        ${
          // M-115 (P4-03): written only when the change sets it, as for the M-113 columns above.
          updates.birth_year !== undefined ? sql`birth_year = ${updates.birth_year},` : sql``
        }
        lock_version = ${nextLockVersion},
        updated_at = ${now},
        updated_by = ${updates.updated_by ?? existing.updated_by}
      WHERE tenant_id = ${tenantId} AND id = ${id} AND lock_version = ${expectedLockVersion}
    `.execute(tx);

    return this.findLeadById(tx, tenantId, id);
  }

  async insertConsentRecord(tx: Tx, consent: ConsentRecordRow): Promise<void> {
    await sql`
      INSERT INTO consent_record (
        id, tenant_id, subject_type, subject_id, purpose, purpose_target,
        notice_version, channel, evidence_ref, captured_by, captured_at, status, created_at
      ) VALUES (
        ${consent.id}, ${consent.tenant_id}, ${consent.subject_type}, ${consent.subject_id},
        ${consent.purpose}, ${consent.purpose_target}, ${consent.notice_version},
        ${consent.channel}, ${consent.evidence_ref}, ${consent.captured_by},
        ${consent.captured_at}, ${consent.status}, ${consent.created_at ?? new Date()}
      )
    `.execute(tx);
  }

  async listConsentsBySubject(
    tx: Tx,
    tenantId: string,
    subjectType: 'CUSTOMER' | 'LEAD',
    subjectId: string,
  ): Promise<ConsentRecordRow[]> {
    const result = await sql<ConsentRecordRow>`
      SELECT * FROM consent_record
      WHERE tenant_id = ${tenantId}
        AND subject_type = ${subjectType}
        AND subject_id = ${subjectId}
      ORDER BY created_at DESC, id DESC
    `.execute(tx);
    return result.rows;
  }

  async insertLeadStatusHistory(tx: Tx, history: LeadStatusHistoryRow): Promise<void> {
    await sql`
      INSERT INTO lead_status_history (
        id, tenant_id, lead_id, from_state, to_state, transition_code,
        reason_code, actor, activity_id, decision_record_id, occurred_at
      ) VALUES (
        ${history.id}, ${history.tenant_id}, ${history.lead_id}, ${history.from_state},
        ${history.to_state}, ${history.transition_code}, ${history.reason_code ?? null},
        ${history.actor}, ${history.activity_id ?? null}, ${history.decision_record_id ?? null},
        ${history.occurred_at ?? new Date()}
      )
    `.execute(tx);
  }

  async findReasonById(tx: Tx, tenantId: string, id: string): Promise<ReasonRow | null> {
    const result = await sql<ReasonRow>`
      SELECT * FROM reason_master WHERE tenant_id = ${tenantId} AND id = ${id}
    `.execute(tx);
    return result.rows[0] ?? null;
  }

  async insertEnquiryHistory(tx: Tx, row: LeadEnquiryHistoryRow): Promise<void> {
    await sql`
      INSERT INTO lead_enquiry_history (
        id, tenant_id, lead_id, outcome, reason_id, next_follow_up_at, note, source, activity_id, actor, occurred_at
      ) VALUES (
        ${row.id}, ${row.tenant_id}, ${row.lead_id}, ${row.outcome}, ${row.reason_id}, ${row.next_follow_up_at},
        ${row.note}, ${row.source}, ${row.activity_id}, ${row.actor}, ${row.occurred_at}
      )
    `.execute(tx);
  }

  async listEnquiryHistory(
    tx: Tx,
    tenantId: string,
    leadId: string,
    limit: number,
  ): Promise<LeadEnquiryHistoryView[]> {
    const result = await sql<LeadEnquiryHistoryView>`
      SELECT h.*, r.reason_type, r.code AS reason_code, r.label AS reason_label
        FROM lead_enquiry_history h
        LEFT JOIN reason_master r ON r.tenant_id = h.tenant_id AND r.id = h.reason_id
       WHERE h.tenant_id = ${tenantId} AND h.lead_id = ${leadId}
       ORDER BY h.occurred_at DESC, h.id DESC
       LIMIT ${limit}
    `.execute(tx);
    return result.rows;
  }

  async insertLeadAssignment(tx: Tx, assignment: LeadAssignmentRow): Promise<void> {
    await sql`
      INSERT INTO lead_assignment (
        id, tenant_id, lead_id, from_user_id, from_queue_id, to_user_id,
        to_queue_id, reason_code, actor, decision_record_id, assigned_at
      ) VALUES (
        ${assignment.id}, ${assignment.tenant_id}, ${assignment.lead_id},
        ${assignment.from_user_id}, ${assignment.from_queue_id}, ${assignment.to_user_id},
        ${assignment.to_queue_id}, ${assignment.reason_code}, ${assignment.actor},
        ${assignment.decision_record_id ?? null}, ${assignment.assigned_at ?? new Date()}
      )
    `.execute(tx);
  }

  async listAssignmentsByLeadId(tx: Tx, tenantId: string, leadId: string): Promise<LeadAssignmentRow[]> {
    const result = await sql<LeadAssignmentRow>`
      SELECT * FROM lead_assignment
      WHERE tenant_id = ${tenantId} AND lead_id = ${leadId}
      ORDER BY assigned_at DESC
    `.execute(tx);
    return result.rows;
  }

  async insertCustomer(tx: Tx, customer: CustomerRow): Promise<void> {
    await sql`
      INSERT INTO customer (
        id, tenant_id, party_type, full_name, home_branch_id, status, lock_version,
        created_at, created_by, updated_at, updated_by
      ) VALUES (
        ${customer.id}, ${customer.tenant_id}, ${customer.party_type}, ${customer.full_name},
        ${customer.home_branch_id}, ${customer.status}, ${customer.lock_version},
        ${customer.created_at}, ${customer.created_by}, ${customer.updated_at}, ${customer.updated_by}
      )
    `.execute(tx);
  }

  async findCustomerById(tx: Tx, tenantId: string, id: string): Promise<CustomerRow | null> {
    const result = await sql<CustomerRow>`
      SELECT * FROM customer WHERE tenant_id = ${tenantId} AND id = ${id}
    `.execute(tx);
    return result.rows[0] ?? null;
  }

  async insertCustomerContactPoint(tx: Tx, cp: CustomerContactPointRow): Promise<void> {
    await sql`
      INSERT INTO customer_contact_point (
        id, tenant_id, customer_id, kind, value, value_hash, is_primary,
        created_at, created_by
      ) VALUES (
        ${cp.id}, ${cp.tenant_id}, ${cp.customer_id}, ${cp.kind}, ${cp.value},
        ${cp.value_hash}, ${cp.is_primary}, ${cp.created_at}, ${cp.created_by}
      )
    `.execute(tx);
  }

  async insertCustomerProfile(tx: Tx, profile: CustomerProfileRow): Promise<void> {
    await sql`
      INSERT INTO customer_profile (
        tenant_id, customer_id, monthly_income, lock_version,
        created_at, created_by, updated_at, updated_by
      ) VALUES (
        ${profile.tenant_id}, ${profile.customer_id}, ${profile.monthly_income}, 1,
        ${profile.created_at}, ${profile.created_by}, ${profile.created_at}, ${profile.created_by}
      )
    `.execute(tx);
  }

  async insertOutboxEvent(tx: Tx, event: OutboxEventRow): Promise<void> {
    await sql`
      INSERT INTO outbox_event (
        id, tenant_id, event_type, event_version, subject_type, subject_id,
        payload, correlation_id, chain_depth, created_at
      ) VALUES (
        ${event.id}, ${event.tenant_id}, ${event.event_type}, ${event.event_version},
        ${event.subject_type}, ${event.subject_id}, ${JSON.stringify(event.payload)}::jsonb,
        ${event.correlation_id}, ${event.chain_depth}, ${event.created_at}
      )
    `.execute(tx);
  }

  async insertAuditEvent(tx: Tx, audit: AuditEventRow): Promise<void> {
    await sql`
      INSERT INTO audit_event (
        id, tenant_id, actor_type, actor_id, action, entity_type, entity_id,
        after, correlation_id, occurred_at
      ) VALUES (
        ${audit.id}, ${audit.tenant_id}, ${audit.actor_type}, ${audit.actor_id},
        ${audit.action}, ${audit.entity_type}, ${audit.entity_id},
        ${JSON.stringify(audit.after)}::jsonb, ${audit.correlation_id}, ${audit.occurred_at}
      )
    `.execute(tx);
  }

  async getIdempotency(
    tx: Tx,
    tenantId: string,
    principalId: string,
    key: string,
  ): Promise<IdempotencyRow | null> {
    const result = await sql<IdempotencyRow>`
      SELECT * FROM idempotency_key
      WHERE tenant_id = ${tenantId} AND principal_id = ${principalId} AND key = ${key}
    `.execute(tx);
    return result.rows[0] ?? null;
  }

  async saveIdempotency(tx: Tx, row: IdempotencyRow): Promise<void> {
    await sql`
      INSERT INTO idempotency_key (
        tenant_id, principal_id, key, method, path, request_hash, status,
        response_status, response_body, resource_ref, created_at, expires_at
      ) VALUES (
        ${row.tenant_id}, ${row.principal_id}, ${row.key}, ${row.method}, ${row.path},
        ${row.request_hash}, ${row.status}, ${row.response_status},
        ${row.response_body ? JSON.stringify(row.response_body) : null}::jsonb,
        ${row.resource_ref ?? null}, ${row.created_at}, ${row.expires_at}
      )
      ON CONFLICT (tenant_id, principal_id, key) DO UPDATE SET
        status = EXCLUDED.status,
        response_status = EXCLUDED.response_status,
        response_body = EXCLUDED.response_body,
        resource_ref = EXCLUDED.resource_ref
    `.execute(tx);
  }
}

/** In-memory implementation of LeadRepository for tests and fast offline execution. */
export class InMemoryLeadRepository implements LeadRepository {
  readonly leads = new Map<string, LeadRow>();
  readonly consents = new Map<string, ConsentRecordRow>();
  readonly statusHistories: LeadStatusHistoryRow[] = [];
  readonly assignments: LeadAssignmentRow[] = [];
  readonly customers = new Map<string, CustomerRow>();
  readonly contactPoints = new Map<string, CustomerContactPointRow>();
  readonly customerProfiles = new Map<string, CustomerProfileRow>();
  readonly outboxEvents: OutboxEventRow[] = [];
  readonly auditEvents: AuditEventRow[] = [];
  readonly idempotencyRecords = new Map<string, IdempotencyRow>();
  readonly reasons = new Map<string, ReasonRow>();
  readonly enquiryHistory: LeadEnquiryHistoryRow[] = [];
  /** P4-03: the reviews and internal dedupe answers written at capture, for unit tests. */
  readonly duplicateReviews: DuplicateReviewRow[] = [];
  readonly dedupeResults: InternalDedupeResultRow[] = [];

  async insertDuplicateReviews(_tx: Tx, rows: DuplicateReviewRow[]): Promise<void> {
    for (const r of rows) {
      const pair = [r.left_id, r.right_id].sort().join(':');
      if (!this.duplicateReviews.some((d) => [d.left_id, d.right_id].sort().join(':') === pair))
        this.duplicateReviews.push({ ...r });
    }
  }

  async insertDedupeResult(_tx: Tx, row: InternalDedupeResultRow): Promise<void> {
    this.dedupeResults.push({ ...row });
  }

  async insertLead(_tx: Tx, lead: LeadRow): Promise<void> {
    this.leads.set(lead.id, { ...lead });
  }

  async findLeadById(_tx: Tx, tenantId: string, id: string): Promise<LeadRow | null> {
    const l = this.leads.get(id);
    return l && l.tenant_id === tenantId ? { ...l } : null;
  }

  async findLeadByIdForUpdate(_tx: Tx, tenantId: string, id: string): Promise<LeadRow | null> {
    return this.findLeadById(_tx, tenantId, id);
  }

  async findLeadsByEmailHash(_tx: Tx, tenantId: string, emailHash: Buffer): Promise<LeadRow[]> {
    return Array.from(this.leads.values())
      .filter(
        (l) =>
          l.tenant_id === tenantId &&
          l.state !== 'MERGED' &&
          l.email_hash &&
          Buffer.compare(l.email_hash, emailHash) === 0,
      )
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, 10)
      .map((l) => ({ ...l }));
  }

  async findLeadsByPincodeAndBirthYear(
    _tx: Tx,
    tenantId: string,
    pincode: string,
    birthYear: number,
  ): Promise<LeadRow[]> {
    return Array.from(this.leads.values())
      .filter(
        (l) =>
          l.tenant_id === tenantId &&
          l.state !== 'MERGED' &&
          l.pincode === pincode &&
          l.birth_year === birthYear,
      )
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, 200)
      .map((l) => ({ ...l }));
  }

  async findLeadsByMobileHash(_tx: Tx, tenantId: string, mobileHashes: Buffer[]): Promise<LeadRow[]> {
    const res: LeadRow[] = [];
    for (const l of this.leads.values()) {
      if (l.tenant_id === tenantId && mobileHashes.some((h) => Buffer.compare(l.mobile_hash, h) === 0)) {
        res.push({ ...l });
      }
    }
    return res.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  }

  async listLeads(
    _tx: Tx,
    params: ListLeadsParams,
  ): Promise<{ leads: LeadRow[]; nextCursor: string | null }> {
    let all = Array.from(this.leads.values()).filter((l) => l.tenant_id === params.tenantId);

    if (params.state) {
      const allowed = params.state.split(',');
      all = all.filter((l) => allowed.includes(l.state));
    }
    if (params.ownerUserId) {
      all = all.filter((l) => l.owner_user_id === params.ownerUserId);
    }
    if (params.branchId) {
      all = all.filter((l) => l.branch_id === params.branchId);
    }

    if (!params.isTenantWide) {
      all = all.filter((l) => {
        if (params.allowedBranchIds && params.allowedBranchIds.includes(l.branch_id)) return true;
        if (
          params.allowedTeamUserIds &&
          l.owner_user_id &&
          params.allowedTeamUserIds.includes(l.owner_user_id)
        )
          return true;
        if (params.allowedOwnUserId && l.owner_user_id === params.allowedOwnUserId) return true;
        if (params.allowedQueueIds && l.owner_queue_id && params.allowedQueueIds.includes(l.owner_queue_id))
          return true;
        return false;
      });
    }

    const byScore = params.sort === '-score';
    const scoreOf = (l: LeadRow) => (byScore ? (l.score ?? -1) : 0);
    all.sort((a, b) => {
      const s = scoreOf(b) - scoreOf(a);
      if (s !== 0) return s;
      const diff = b.created_at.getTime() - a.created_at.getTime();
      return diff !== 0 ? diff : b.id.localeCompare(a.id);
    });

    if (params.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(params.cursor, 'base64url').toString('utf8'));
        const cursorTime = new Date(decoded.k).getTime();
        const cursorId = decoded.id;
        const cursorScore = byScore ? Number(decoded.s) : 0;
        const idx = all.findIndex((l) => {
          const s = scoreOf(l);
          if (s !== cursorScore) return s < cursorScore;
          const lTime = l.created_at.getTime();
          return lTime < cursorTime || (lTime === cursorTime && l.id < cursorId);
        });
        all = idx >= 0 ? all.slice(idx) : [];
      } catch {
        // ignore invalid cursor
      }
    }

    const hasMore = all.length > params.limit;
    const leads = hasMore ? all.slice(0, params.limit) : all;

    let nextCursor: string | null = null;
    if (hasMore && leads.length > 0) {
      const last = leads[leads.length - 1]!;
      nextCursor = Buffer.from(
        JSON.stringify({
          k: last.created_at.toISOString(),
          id: last.id,
          ...(byScore ? { s: scoreOf(last) } : {}),
        }),
      ).toString('base64url');
    }

    return { leads, nextCursor };
  }

  async updateLead(
    _tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<LeadRow>,
  ): Promise<LeadRow | null> {
    const existing = this.leads.get(id);
    if (!existing || existing.tenant_id !== tenantId) return null;
    if (existing.lock_version !== expectedLockVersion) return null;

    const updated: LeadRow = {
      ...existing,
      ...updates,
      lock_version: existing.lock_version + 1,
      updated_at: new Date(),
    };
    this.leads.set(id, updated);
    return { ...updated };
  }

  async insertConsentRecord(_tx: Tx, consent: ConsentRecordRow): Promise<void> {
    this.consents.set(consent.id, { ...consent });
  }

  async listConsentsBySubject(
    _tx: Tx,
    tenantId: string,
    subjectType: 'CUSTOMER' | 'LEAD',
    subjectId: string,
  ): Promise<ConsentRecordRow[]> {
    return Array.from(this.consents.values())
      .filter((c) => c.tenant_id === tenantId && c.subject_type === subjectType && c.subject_id === subjectId)
      .sort((a, b) => b.captured_at.getTime() - a.captured_at.getTime());
  }

  async insertLeadStatusHistory(_tx: Tx, history: LeadStatusHistoryRow): Promise<void> {
    this.statusHistories.push({ ...history });
  }

  async findReasonById(_tx: Tx, tenantId: string, id: string): Promise<ReasonRow | null> {
    const r = this.reasons.get(id);
    return r && r.tenant_id === tenantId ? { ...r } : null;
  }

  async insertEnquiryHistory(_tx: Tx, row: LeadEnquiryHistoryRow): Promise<void> {
    this.enquiryHistory.push({ ...row });
  }

  async listEnquiryHistory(
    _tx: Tx,
    tenantId: string,
    leadId: string,
    limit: number,
  ): Promise<LeadEnquiryHistoryView[]> {
    return this.enquiryHistory
      .filter((h) => h.tenant_id === tenantId && h.lead_id === leadId)
      .sort((a, b) => b.occurred_at.getTime() - a.occurred_at.getTime() || b.id.localeCompare(a.id))
      .slice(0, limit)
      .map((h) => {
        const r = h.reason_id ? this.reasons.get(h.reason_id) : undefined;
        return {
          ...h,
          reason_type: r?.reason_type ?? null,
          reason_code: r?.code ?? null,
          reason_label: r?.label ?? null,
        };
      });
  }

  async insertLeadAssignment(_tx: Tx, assignment: LeadAssignmentRow): Promise<void> {
    this.assignments.push({ ...assignment });
  }

  async listAssignmentsByLeadId(_tx: Tx, tenantId: string, leadId: string): Promise<LeadAssignmentRow[]> {
    return this.assignments
      .filter((a) => a.tenant_id === tenantId && a.lead_id === leadId)
      .sort((a, b) => new Date(b.assigned_at ?? 0).getTime() - new Date(a.assigned_at ?? 0).getTime());
  }

  async insertCustomer(_tx: Tx, customer: CustomerRow): Promise<void> {
    this.customers.set(customer.id, { ...customer });
  }

  async findCustomerById(_tx: Tx, tenantId: string, id: string): Promise<CustomerRow | null> {
    const c = this.customers.get(id);
    return c && c.tenant_id === tenantId ? { ...c } : null;
  }

  async insertCustomerContactPoint(_tx: Tx, cp: CustomerContactPointRow): Promise<void> {
    this.contactPoints.set(cp.id, { ...cp });
  }

  async insertCustomerProfile(_tx: Tx, profile: CustomerProfileRow): Promise<void> {
    this.customerProfiles.set(profile.customer_id, { ...profile });
  }

  async insertOutboxEvent(_tx: Tx, event: OutboxEventRow): Promise<void> {
    this.outboxEvents.push({ ...event });
  }

  async insertAuditEvent(_tx: Tx, audit: AuditEventRow): Promise<void> {
    this.auditEvents.push({ ...audit });
  }

  async getIdempotency(
    _tx: Tx,
    tenantId: string,
    principalId: string,
    key: string,
  ): Promise<IdempotencyRow | null> {
    return this.idempotencyRecords.get(`${tenantId}:${principalId}:${key}`) ?? null;
  }

  async saveIdempotency(_tx: Tx, row: IdempotencyRow): Promise<void> {
    this.idempotencyRecords.set(`${row.tenant_id}:${row.principal_id}:${row.key}`, { ...row });
  }
}
