// apps/api/src/modules/origination/sanctions/post-sanction-service.ts — owner: Devyani (MOD-SND, P4-10).
//
// A sanction letter is not money. This is what happens between it and disbursal: the conditions the bank attached,
// the documents it wants before (OTC) or after (PDD) releasing funds, the eNACH mandate, the e-signed agreement and
// the final terms. Kept out of service.ts, which is already 731 lines and carries three people's merges.
//
// Two shapes for almost every write: a public method that opens its own transaction, and an *InTx twin that joins
// the caller's. A lender feed (P1-07's morning sheet, P4-11's API) runs inside the import's transaction, and a
// nested withTenantTx would take a second pooled connection — not atomic with the batch, and able to deadlock
// against the locks it already holds. That is the mistake found in voidTranche during P1-07.
import {
  AppError,
  dateOnlyToDate,
  todayDateOnly,
  type CreateOtcPddItemInput,
  type CreateSanctionConditionInput,
  type EsignStatus,
  type MandateStatus,
  type OtcPddItemResponse,
  type PostSanctionPort,
  type PostSanctionStateResponse,
  type RequestContext,
  type SanctionConditionResponse,
  type SanctionOfferResponse,
  type SaveSanctionOfferInput,
  type Tx,
  type TxRunner,
  type UpdateOtcPddItemInput,
  type UpdatePostSanctionStateInput,
  type UpdateSanctionConditionInput,
  type AuditPort,
} from '@dsa/contracts';
import { ulid } from 'ulid';
import type { OtcPddItemRow, SanctionConditionRow, SanctionOfferRow } from './post-sanction-types';
import { toConditionResponse, toOfferResponse, toOtcPddItemResponse } from './post-sanction-types';
import type { PostSanctionRepository, SanctionStateRow } from './post-sanction-repository';

export interface PostSanctionServiceDeps {
  repository: PostSanctionRepository;
  txRunner: TxRunner;
  audit?: AuditPort;
  /** Books the overdue sweep the first time anything is given a due date. Absent in unit tests. */
  scheduleSweep?: (tx: Tx, tenantId: string) => Promise<boolean>;
}

export class PostSanctionService implements PostSanctionPort {
  constructor(private readonly deps: PostSanctionServiceDeps) {}

  // --------------------------------------------------------------------------
  // Guards
  // --------------------------------------------------------------------------

  private assertPermission(ctx: RequestContext, code: string): void {
    if (!ctx.principal.grants.some((g) => g.code === code)) {
      throw AppError.of('FORBIDDEN', `Missing required permission: ${code}`);
    }
  }

  /** Reading the tab. Recording a sanction implies being allowed to look at one. */
  private assertRead(ctx: RequestContext): void {
    const allowed = ['sanction.read', 'sanction.record'];
    if (!ctx.principal.grants.some((g) => allowed.includes(g.code))) {
      throw AppError.of('FORBIDDEN', 'Missing required permission: sanction.read');
    }
  }

  /**
   * An unknown sanction, another tenant's sanction and one outside the caller's scope are all 404: an id must not
   * be probeable. The state row doubles as the existence check, so nothing reads the sanction twice.
   */
  private async requireSanction(tx: Tx, ctx: RequestContext, sanctionId: string): Promise<SanctionStateRow> {
    const state = await this.deps.repository.findState(tx, ctx.principal.tenantId, sanctionId);
    if (!state) throw AppError.of('NOT_FOUND', `Sanction ${sanctionId} not found`);
    return state;
  }

  private nextId(prefix: 'scnd' | 'opdd' | 'soff'): string {
    return `${prefix}_${ulid()}`;
  }

  /** The offer table has no currency column, so anything but rupees would be stored as a wrong number. */
  private rupees(money: { amount: string; currency: string } | null | undefined): string | null {
    if (money === null || money === undefined) return null;
    if (money.currency !== 'INR') {
      throw AppError.of('VALIDATION_ERROR', 'Only INR amounts are supported here.', [
        { issue: 'UNSUPPORTED_CURRENCY', field: 'currency' },
      ]);
    }
    return money.amount;
  }

  /**
   * `audit_event.action` carries a CHECK of `^[a-z_]+\.[a-z_]+$` (migration 0002), so an action is exactly
   * `entity.verb`: one dot, lower case and underscores only. A compound noun uses an underscore, never a second
   * dot — `sanction_condition.created`, not `sanction.condition.created`, which the database rejects with 23514
   * and the API surfaces as a 422. TEST-SND-018 holds every action here to that pattern, because the port
   * fake accepts any string and a bad name would otherwise only fail against a real Postgres.
   */
  private async audit(
    tx: Tx,
    ctx: RequestContext,
    action: string,
    entityType: string,
    entityId: string,
    after: Record<string, unknown>,
    before?: Record<string, unknown>,
  ): Promise<void> {
    // In the same transaction as the change it describes, never after it.
    await this.deps.audit?.record(tx, ctx, { action, entityType, entityId, before, after });
  }

  // --------------------------------------------------------------------------
  // Reading the tab
  // --------------------------------------------------------------------------

  async getPostSanction(
    ctx: RequestContext,
    sanctionId: string,
  ): Promise<{
    state: PostSanctionStateResponse;
    offer: SanctionOfferResponse | null;
    conditions: SanctionConditionResponse[];
    items: OtcPddItemResponse[];
  }> {
    this.assertRead(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tenantId = ctx.principal.tenantId;
      const state = await this.requireSanction(tx, ctx, sanctionId);
      // One day for the whole response, so a list cannot show one row overdue and the next not because the clock
      // moved between two rows.
      const on = todayDateOnly(ctx.now);
      const [offer, conditions, items] = await Promise.all([
        this.deps.repository.findOffer(tx, tenantId, sanctionId),
        this.deps.repository.listConditions(tx, tenantId, sanctionId),
        this.deps.repository.listItems(tx, tenantId, sanctionId),
      ]);
      return {
        state: this.toStateResponse(sanctionId, state),
        offer: offer ? toOfferResponse(offer) : null,
        conditions: conditions.map((c) => toConditionResponse(c, on)),
        items: items.map((i) => toOtcPddItemResponse(i, on)),
      };
    });
  }

  private toStateResponse(sanctionId: string, row: SanctionStateRow): PostSanctionStateResponse {
    return {
      sanctionId: sanctionId as PostSanctionStateResponse['sanctionId'],
      mandateStatus: row.mandate_status,
      mandateReference: row.mandate_reference,
      esignStatus: row.esign_status,
      esignCompletedAt: row.esign_completed_at === null ? null : row.esign_completed_at.toISOString(),
      lockVersion: row.lock_version,
    };
  }

  // --------------------------------------------------------------------------
  // Conditions
  // --------------------------------------------------------------------------

  async createCondition(
    ctx: RequestContext,
    sanctionId: string,
    input: CreateSanctionConditionInput,
  ): Promise<SanctionConditionResponse> {
    this.assertPermission(ctx, 'sanction.record');
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      await this.requireSanction(tx, ctx, sanctionId);
      const row: SanctionConditionRow = {
        id: this.nextId('scnd'),
        tenant_id: ctx.principal.tenantId,
        sanction_id: sanctionId,
        text: input.text.trim(),
        status: 'OPEN',
        owner_user_id: input.ownerUserId ?? null,
        due_date: input.dueDate ? dateOnlyToDate(input.dueDate) : null,
        met_at: null,
        met_by: null,
        source: input.source ?? 'MANUAL',
        lock_version: 0,
        created_at: ctx.now,
        created_by: ctx.principal.id,
        updated_at: ctx.now,
        updated_by: ctx.principal.id,
      };
      const saved = await this.deps.repository.insertCondition(tx, row);
      await this.audit(tx, ctx, 'sanction_condition.created', 'SANCTION_CONDITION', saved.id, {
        sanctionId,
        dueDate: input.dueDate ?? null,
        source: row.source,
      });
      if (row.due_date) await this.deps.scheduleSweep?.(tx, ctx.principal.tenantId);
      return toConditionResponse(saved, todayDateOnly(ctx.now));
    });
  }

  async updateCondition(
    ctx: RequestContext,
    conditionId: string,
    input: UpdateSanctionConditionInput,
    ifMatch: number,
  ): Promise<SanctionConditionResponse> {
    this.assertPermission(ctx, 'sanction.record');
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tenantId = ctx.principal.tenantId;
      const current = await this.deps.repository.findCondition(tx, tenantId, conditionId);
      if (!current) throw AppError.of('NOT_FOUND', `Condition ${conditionId} not found`);

      const status = input.status ?? current.status;
      // The CHECK pairs met_at with a closed status: a condition that is MET or WAIVED says when, one that is OPEN
      // says nothing. Re-opening a closed condition clears both, so it cannot keep a stale "cleared by".
      const closing = status !== 'OPEN';
      const wasClosed = current.status !== 'OPEN';
      const merged: Partial<SanctionConditionRow> = {
        text: input.text?.trim() ?? current.text,
        status,
        owner_user_id: input.ownerUserId === undefined ? current.owner_user_id : input.ownerUserId,
        due_date:
          input.dueDate === undefined
            ? current.due_date
            : input.dueDate === null
              ? null
              : dateOnlyToDate(input.dueDate),
        met_at: closing ? (wasClosed ? current.met_at : ctx.now) : null,
        met_by: closing ? (wasClosed ? current.met_by : ctx.principal.id) : null,
        updated_by: ctx.principal.id,
      };

      const saved = await this.deps.repository.updateCondition(tx, tenantId, conditionId, ifMatch, merged);
      if (!saved) throw AppError.of('VERSION_CONFLICT', `Condition ${conditionId} has changed.`);

      await this.audit(
        tx,
        ctx,
        'sanction_condition.updated',
        'SANCTION_CONDITION',
        conditionId,
        { status: saved.status },
        { status: current.status },
      );
      if (saved.due_date) await this.deps.scheduleSweep?.(tx, tenantId);
      return toConditionResponse(saved, todayDateOnly(ctx.now));
    });
  }

  // --------------------------------------------------------------------------
  // OTC and PDD documents
  // --------------------------------------------------------------------------

  async createItem(
    ctx: RequestContext,
    sanctionId: string,
    input: CreateOtcPddItemInput,
  ): Promise<OtcPddItemResponse> {
    this.assertPermission(ctx, 'sanction.record');
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      await this.requireSanction(tx, ctx, sanctionId);
      const row: OtcPddItemRow = {
        id: this.nextId('opdd'),
        tenant_id: ctx.principal.tenantId,
        sanction_id: sanctionId,
        kind: input.kind,
        description: input.description.trim(),
        status: 'PENDING',
        due_date: input.dueDate ? dateOnlyToDate(input.dueDate) : null,
        document_id: null,
        received_at: null,
        received_by: null,
        lock_version: 0,
        created_at: ctx.now,
        created_by: ctx.principal.id,
        updated_at: ctx.now,
        updated_by: ctx.principal.id,
      };
      const saved = await this.deps.repository.insertItem(tx, row);
      await this.audit(tx, ctx, 'otc_pdd_item.created', 'OTC_PDD_ITEM', saved.id, {
        sanctionId,
        kind: row.kind,
        dueDate: input.dueDate ?? null,
      });
      if (row.due_date) await this.deps.scheduleSweep?.(tx, ctx.principal.tenantId);
      return toOtcPddItemResponse(saved, todayDateOnly(ctx.now));
    });
  }

  async updateItem(
    ctx: RequestContext,
    itemId: string,
    input: UpdateOtcPddItemInput,
    ifMatch: number,
  ): Promise<OtcPddItemResponse> {
    this.assertPermission(ctx, 'sanction.record');
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tenantId = ctx.principal.tenantId;
      const current = await this.deps.repository.findItem(tx, tenantId, itemId);
      if (!current) throw AppError.of('NOT_FOUND', `Item ${itemId} not found`);

      const status = input.status ?? current.status;
      // received_at pairs with RECEIVED only. A waived item was never received, so it carries neither.
      const received = status === 'RECEIVED';
      const wasReceived = current.status === 'RECEIVED';
      const merged: Partial<OtcPddItemRow> = {
        description: input.description?.trim() ?? current.description,
        status,
        due_date:
          input.dueDate === undefined
            ? current.due_date
            : input.dueDate === null
              ? null
              : dateOnlyToDate(input.dueDate),
        document_id: input.documentId === undefined ? current.document_id : input.documentId,
        received_at: received ? (wasReceived ? current.received_at : ctx.now) : null,
        received_by: received ? (wasReceived ? current.received_by : ctx.principal.id) : null,
        updated_by: ctx.principal.id,
      };

      const saved = await this.deps.repository.updateItem(tx, tenantId, itemId, ifMatch, merged);
      if (!saved) throw AppError.of('VERSION_CONFLICT', `Item ${itemId} has changed.`);

      await this.audit(
        tx,
        ctx,
        'otc_pdd_item.updated',
        'OTC_PDD_ITEM',
        itemId,
        { status: saved.status },
        { status: current.status },
      );
      if (saved.due_date) await this.deps.scheduleSweep?.(tx, tenantId);
      return toOtcPddItemResponse(saved, todayDateOnly(ctx.now));
    });
  }

  // --------------------------------------------------------------------------
  // The final offer
  // --------------------------------------------------------------------------

  /**
   * One offer per sanction. Split into a create and an update rather than one PUT, because the API's own rule is
   * that If-Match is required on PUT — which would leave no way to record the first offer, there being no version
   * to match yet.
   */
  async createOffer(
    ctx: RequestContext,
    sanctionId: string,
    input: SaveSanctionOfferInput,
  ): Promise<SanctionOfferResponse> {
    this.assertPermission(ctx, 'sanction.record');
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tenantId = ctx.principal.tenantId;
      await this.requireSanction(tx, ctx, sanctionId);
      if (await this.deps.repository.findOffer(tx, tenantId, sanctionId)) {
        throw AppError.of('INVALID_STATE', `Sanction ${sanctionId} already has an offer; update it instead.`);
      }
      const columns = this.offerColumns(ctx, input);
      const saved = await this.deps.repository.insertOffer(tx, {
        id: this.nextId('soff'),
        tenant_id: tenantId,
        sanction_id: sanctionId,
        ...columns,
        lock_version: 0,
        created_at: ctx.now,
        created_by: ctx.principal.id,
        updated_at: ctx.now,
      });
      await this.audit(tx, ctx, 'sanction_offer.recorded', 'SANCTION_OFFER', saved.id, { sanctionId });
      return toOfferResponse(saved);
    });
  }

  async updateOffer(
    ctx: RequestContext,
    sanctionId: string,
    input: SaveSanctionOfferInput,
    ifMatch: number,
  ): Promise<SanctionOfferResponse> {
    this.assertPermission(ctx, 'sanction.record');
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tenantId = ctx.principal.tenantId;
      await this.requireSanction(tx, ctx, sanctionId);
      const current = await this.deps.repository.findOffer(tx, tenantId, sanctionId);
      if (!current) throw AppError.of('NOT_FOUND', `Sanction ${sanctionId} has no offer recorded`);

      const saved = await this.deps.repository.updateOffer(
        tx,
        tenantId,
        current.id,
        ifMatch,
        this.offerColumns(ctx, input),
      );
      if (!saved) throw AppError.of('VERSION_CONFLICT', `Offer for sanction ${sanctionId} has changed.`);
      await this.audit(tx, ctx, 'sanction_offer.updated', 'SANCTION_OFFER', saved.id, { sanctionId });
      return toOfferResponse(saved);
    });
  }

  /** Every term is replaced on each save: an offer is a whole set of terms, not a bag of independent fields. */
  private offerColumns(ctx: RequestContext, input: SaveSanctionOfferInput) {
    return {
      final_amount: this.rupees(input.finalAmount),
      final_tenure_months: input.finalTenureMonths ?? null,
      final_rate_value: input.finalRateValue == null ? null : String(input.finalRateValue),
      final_rate_type: input.finalRateType ?? null,
      emi_amount: this.rupees(input.emiAmount),
      processing_fee: this.rupees(input.processingFee),
      accepted_on: input.acceptedOn ? dateOnlyToDate(input.acceptedOn) : null,
      notes: input.notes ?? null,
      updated_by: ctx.principal.id,
    };
  }

  // --------------------------------------------------------------------------
  // Mandate and e-signature
  // --------------------------------------------------------------------------

  async updateState(
    ctx: RequestContext,
    sanctionId: string,
    input: UpdatePostSanctionStateInput,
    ifMatch: number,
  ): Promise<PostSanctionStateResponse> {
    this.assertPermission(ctx, 'sanction.record');
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) =>
      this.updateStateInTx(tx, ctx, sanctionId, input, ifMatch),
    );
  }

  /** The body, in a transaction the caller owns. The permission check lives here so no entry point can skip it. */
  async updateStateInTx(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
    input: UpdatePostSanctionStateInput,
    ifMatch: number,
  ): Promise<PostSanctionStateResponse> {
    this.assertPermission(ctx, 'sanction.record');
    const tenantId = ctx.principal.tenantId;
    const current = await this.requireSanction(tx, ctx, sanctionId);

    const esignStatus: EsignStatus = input.esignStatus ?? current.esign_status;
    const signed = esignStatus === 'SIGNED';
    const saved = await this.deps.repository.updateState(tx, tenantId, sanctionId, ifMatch, {
      mandate_status: input.mandateStatus ?? current.mandate_status,
      mandate_reference:
        input.mandateReference === undefined ? current.mandate_reference : input.mandateReference,
      esign_status: esignStatus,
      // The CHECK pairs the completion time with SIGNED. Set once and kept, so re-saving SIGNED does not move it.
      esign_completed_at: signed ? (current.esign_completed_at ?? ctx.now) : null,
      updated_by: ctx.principal.id,
    });
    if (!saved) throw AppError.of('VERSION_CONFLICT', `Sanction ${sanctionId} has changed.`);

    await this.audit(
      tx,
      ctx,
      'sanction.post_sanction_updated',
      'SANCTION',
      sanctionId,
      { mandateStatus: saved.mandate_status, esignStatus: saved.esign_status },
      { mandateStatus: current.mandate_status, esignStatus: current.esign_status },
    );
    return this.toStateResponse(sanctionId, saved);
  }

  // --------------------------------------------------------------------------
  // PostSanctionPort — what a lender feed reaches, inside the caller's transaction
  // --------------------------------------------------------------------------

  async markConditionMetByText(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
    conditionText: string,
  ): Promise<{ conditionId: string } | null> {
    this.assertPermission(ctx, 'sanction.record');
    const tenantId = ctx.principal.tenantId;
    const match = await this.deps.repository.findOpenConditionByText(tx, tenantId, sanctionId, conditionText);
    // Null, not an error: an unrecognised line in a bank's sheet is an exception row for a person to read.
    if (!match) return null;

    const saved = await this.deps.repository.updateCondition(tx, tenantId, match.id, match.lock_version, {
      text: match.text,
      status: 'MET',
      owner_user_id: match.owner_user_id,
      due_date: match.due_date,
      met_at: ctx.now,
      met_by: ctx.principal.id,
      updated_by: ctx.principal.id,
    });
    if (!saved) throw AppError.of('VERSION_CONFLICT', `Condition ${match.id} has changed.`);

    await this.audit(tx, ctx, 'sanction_condition.met_from_feed', 'SANCTION_CONDITION', match.id, {
      sanctionId,
      source: 'FEED',
    });
    return { conditionId: match.id };
  }

  async setMandateState(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
    input: { status: MandateStatus; reference?: string | null },
  ): Promise<void> {
    const current = await this.requireSanction(tx, ctx, sanctionId);
    await this.updateStateInTx(
      tx,
      ctx,
      sanctionId,
      { mandateStatus: input.status, mandateReference: input.reference ?? current.mandate_reference },
      current.lock_version,
    );
  }

  async setEsignState(tx: Tx, ctx: RequestContext, sanctionId: string, status: EsignStatus): Promise<void> {
    const current = await this.requireSanction(tx, ctx, sanctionId);
    await this.updateStateInTx(tx, ctx, sanctionId, { esignStatus: status }, current.lock_version);
  }

  async countOverdue(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
  ): Promise<{ conditions: number; documents: number }> {
    const tenantId = ctx.principal.tenantId;
    const on = todayDateOnly(ctx.now);
    const { conditions, items } = await this.deps.repository.listOverdue(tx, tenantId, on);
    return {
      conditions: conditions.filter((c) => c.sanction_id === sanctionId).length,
      documents: items.filter((i) => i.sanction_id === sanctionId).length,
    };
  }
}
