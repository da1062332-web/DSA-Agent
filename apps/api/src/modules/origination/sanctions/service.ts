// apps/api/src/modules/origination/sanctions/service.ts — owner: Dev 3 (MOD-SND Service)
import {
  type AuditPort,
  AppError,
  type ApplicationPort,
  type CancelSanctionRequest,
  type DisbursementTrancheDto,
  type ExceptionApprovalRequest,
  type RecordSanctionRequest,
  type RecordTrancheRequest,
  type RequestContext,
  type SanctionDto,
  type Tx,
  type TxRunner,
  type VerifyTrancheRequest,
  type VoidTrancheRequest,
  withLegacy,
} from '@dsa/contracts';
import { createHash } from 'node:crypto';
import { ulid } from 'ulid';
import type { SanctionRepository } from './repository';
import { toSanctionDto, toTrancheDto, type DisbursementTrancheRow, type SanctionRow } from './types';

/** The total of the payouts that count against an approval: recorded or verified. `except` leaves one out. */
const countedTotal = (tranches: DisbursementTrancheRow[], except?: string): number =>
  tranches
    .filter((t) => t.id !== except && (t.status === 'RECORDED' || t.status === 'VERIFIED'))
    .reduce((sum, t) => sum + Number(t.amount), 0);

/** How far paid out a case or an application reads; -1 for any other status, which a payout correction leaves alone. */
const PAID_RANK: Record<string, number> = { SANCTIONED: 0, PARTIALLY_DISBURSED: 1, DISBURSED: 2 };
const paidRank = (status: string): number => PAID_RANK[status] ?? -1;

export class SanctionService {
  constructor(
    private readonly repo: SanctionRepository,
    private readonly txRunner: TxRunner,
    private readonly applicationPort?: ApplicationPort,
    /** Audit trail for every sanction and disbursement change, written in the same transaction as the change and its outbox event
     *  (Contracts: audit and outbox with the state change). Optional only so older unit tests keep constructing the service;
     *  production (router.ts) always passes deps.audit. Role audit 2026-12-09 found these actions had no audit records. */
    private readonly audit?: AuditPort,
  ) {}

  /** A lender roll-up on the application (ROLLUP-4, ROLLUP-5). The application module writes the status, history, event
   *  and audit; this module never writes loan_application. */
  private async rollUpApplication(
    tx: Tx,
    ctx: RequestContext,
    lenderCase: { id: string; application_id: string; product_version_id: string | null },
    transitionCode: 'ROLLUP-4' | 'ROLLUP-5',
    toStatus: 'SANCTIONED' | 'PARTIALLY_DISBURSED' | 'DISBURSED',
  ): Promise<void> {
    if (!this.applicationPort) {
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The application module is not available.');
    }
    await this.applicationPort.rollUpStatus(tx, ctx, {
      applicationId: lenderCase.application_id,
      transitionCode,
      toStatus,
      toSubStatus: null,
      causedByLenderCaseId: lenderCase.id,
      productVersionId: lenderCase.product_version_id,
    });
  }

  /**
   * After a payout stops counting (cancelled, or returned at verification), the banking partner case and the application step
   * back to what is still paid out: DISBURSED, PARTIALLY_DISBURSED or SANCTIONED. People cannot make these moves (the case
   * state machine only goes forward); this is the system's own correction, and it leaves a CLOSED case or application alone.
   * Returns the case's new status, or null when it did not move.
   */
  private async stepBackDisbursement(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
    reasonText: string,
  ): Promise<'SANCTIONED' | 'PARTIALLY_DISBURSED' | null> {
    const tenantId = ctx.principal.tenantId;
    const sanction = await this.repo.findSanctionById(tx, tenantId, sanctionId);
    if (!sanction) return null;
    const lenderCase = await this.repo.findLenderCase(tx, tenantId, sanction.lender_case_id);
    if (!lenderCase) return null;

    // The record path's own test, over every version of the case's approval: full when one version's payouts reach it.
    let paid = 0;
    let full = false;
    for (const version of await this.repo.listSanctionsByCase(tx, tenantId, lenderCase.id)) {
      const total = countedTotal(await this.repo.listTranchesBySanction(tx, tenantId, version.id));
      paid += total;
      full ||= total > 0 && total >= Number(version.amount);
    }
    const target = paid > 0 ? 'PARTIALLY_DISBURSED' : 'SANCTIONED';
    if (full || paidRank(target) >= paidRank(lenderCase.status)) return null;

    await this.repo.updateLenderCaseStatus(tx, tenantId, lenderCase.id, target, ctx.principal.id, reasonText);

    // The application reads as its furthest-paid case, so another case that paid out keeps it where it is.
    const others = (
      await this.repo.listLenderCasesByApplication(tx, tenantId, lenderCase.application_id)
    ).filter((c) => c.id !== lenderCase.id);
    if (others.some((c) => c.status === 'DISBURSED' || c.status === 'CLOSED')) return target;
    const applicationTarget = others.some((c) => c.status === 'PARTIALLY_DISBURSED')
      ? 'PARTIALLY_DISBURSED'
      : target;
    const application = await this.applicationPort?.getApplicationSummary(
      tx,
      ctx,
      lenderCase.application_id,
      { forUpdate: true },
    );
    if (application && paidRank(application.status) > paidRank(applicationTarget)) {
      const code = applicationTarget === 'SANCTIONED' ? 'ROLLUP-4' : 'ROLLUP-5';
      await this.rollUpApplication(tx, ctx, lenderCase, code, applicationTarget);
    }
    return target;
  }

  /**
   * What the commission subscriber needs to price a verified tranche (P2-01). Resolved here, in the module that owns
   * sanctions and lender cases, so the subscriber reads the event and nothing else: finance never queries origination's
   * tables. Any field that cannot be resolved is emitted as null rather than guessed; the subscriber refuses to price a
   * tranche it cannot band, which dead-letters the event with a readable reason instead of billing a wrong rate.
   */
  private async resolveCommissionContext(
    tx: Tx,
    ctx: RequestContext,
    tranche: DisbursementTrancheRow,
  ): Promise<{
    lenderId: string | null;
    lenderCaseId: string | null;
    applicationId: string | null;
    productCategory: string | null;
    connectorId: string | null;
  }> {
    const empty = {
      lenderId: null,
      lenderCaseId: null,
      applicationId: null,
      productCategory: null,
      connectorId: null,
    };
    const sanction = await this.repo.findSanctionById(tx, ctx.principal.tenantId, tranche.sanction_id);
    if (!sanction) return empty;

    const lenderCase = await this.repo.findLenderCase(tx, ctx.principal.tenantId, sanction.lender_case_id);
    if (!lenderCase) return { ...empty, lenderCaseId: sanction.lender_case_id };

    let productCategory: string | null = null;
    let connectorId: string | null = null;
    if (this.applicationPort) {
      const application = await this.applicationPort.getApplicationSummary(
        tx,
        ctx,
        lenderCase.application_id,
      );
      productCategory = application?.productCategory ?? null;
      // P2-03: the partner whose lead this is; the commission subscriber splits the commission up that partner's chain.
      connectorId = application?.connectorId ?? null;
    }

    return {
      lenderId: lenderCase.lender_id,
      lenderCaseId: lenderCase.id,
      applicationId: lenderCase.application_id,
      productCategory,
      connectorId,
    };
  }

  private checkPermission(ctx: RequestContext, requiredPermission: string): void {
    const hasGrant = ctx.principal.grants.some((g) => g.code === requiredPermission);
    if (!hasGrant) {
      throw AppError.of('FORBIDDEN', `Missing required permission: ${requiredPermission}`);
    }
  }

  /**
   * Reading sanctions (sanction.read) and disbursement tranches (disbursement.read). Each also accepts the four action permissions the
   * Sanction and disbursement screen was shown for before the split (LEGACY_PARENTS), so no role loses the screen when this ships
   * (docs/PERMISSION_UI_VISIBILITY_AUDIT.md F-02). Checked before any lookup, so an id cannot be probed without it.
   */
  private checkReadAccess(ctx: RequestContext, code: 'sanction.read' | 'disbursement.read'): void {
    const allowed: string[] = withLegacy(code);
    if (!ctx.principal.grants.some((g) => allowed.includes(g.code))) {
      throw AppError.of('FORBIDDEN', `One of these permissions is required: ${allowed.join(', ')}`);
    }
  }

  async recordSanction(
    ctx: RequestContext,
    lenderCaseId: string,
    req: RecordSanctionRequest,
  ): Promise<{ sanction: SanctionDto }> {
    this.checkPermission(ctx, 'sanction.record');
    const tenantId = ctx.principal.tenantId;

    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const lenderCase = await this.repo.findLenderCase(tx, tenantId, lenderCaseId);
      if (!lenderCase) {
        throw AppError.of('NOT_FOUND', `Banking partner case ${lenderCaseId} not found`);
      }

      const eligibleStatuses = [
        'UNDER_PROCESSING',
        'SUBMITTED',
        'QUERY_RAISED',
        'QUERY_RESPONDED',
        'SANCTIONED',
      ];
      if (!eligibleStatuses.includes(lenderCase.status)) {
        throw AppError.of(
          'INVALID_CASE_STATUS',
          `Banking partner case in status ${lenderCase.status} is not eligible for approval recording`,
        );
      }

      const existingSanctions = await this.repo.listSanctionsByCase(tx, tenantId, lenderCaseId);
      const nextVersion =
        existingSanctions.length > 0 ? Math.max(...existingSanctions.map((s) => s.version)) + 1 : 1;

      // Revise prior active sanctions
      for (const prev of existingSanctions) {
        if (prev.status === 'ACTIVE') {
          await this.repo.updateSanction(tx, {
            ...prev,
            status: 'REVISED',
            updated_by: ctx.principal.id,
          });
        }
      }

      const sanctionId = `snc_${ulid()}`;
      const now = new Date().toISOString();

      const newSanctionRow: SanctionRow = {
        id: sanctionId,
        tenant_id: tenantId,
        lender_case_id: lenderCaseId,
        version: nextVersion,
        amount: req.amount.toFixed(2),
        tenure_months: req.tenureMonths,
        rate_value: req.rateValue.toFixed(4),
        rate_type: req.rateType,
        benchmark_text: req.benchmarkText ?? null,
        fees_text: req.feesText ?? null,
        conditions: req.conditions ?? [],
        sanction_date: req.sanctionDate,
        valid_until: req.validUntil,
        letter_document_id: req.letterDocumentId ?? null,
        status: 'ACTIVE',
        source: req.source ?? 'MANUAL',
        cancel_reason: null,
        lock_version: 0,
        created_at: now,
        created_by: ctx.principal.id,
        updated_at: now,
        updated_by: ctx.principal.id,
      };

      const created = await this.repo.insertSanction(tx, newSanctionRow);

      // Roll up lender case to SANCTIONED if not yet sanctioned
      if (lenderCase.status !== 'SANCTIONED') {
        await this.repo.updateLenderCaseStatus(
          tx,
          tenantId,
          lenderCaseId,
          'SANCTIONED',
          ctx.principal.id,
          'Lender sanction terms recorded',
        );

        // Application status roll-up ROLLUP-4
        await this.rollUpApplication(tx, ctx, lenderCase, 'ROLLUP-4', 'SANCTIONED');
      }

      // Outbox event
      await this.repo.emitOutboxEvent(tx, {
        id: `evt_${ulid()}`,
        tenantId,
        eventName: 'sanction.recorded',
        aggregateType: 'sanction',
        aggregateId: sanctionId,
        payload: {
          sanctionId,
          lenderCaseId,
          version: nextVersion,
          amount: req.amount,
          validUntil: req.validUntil,
          actor: ctx.principal.id,
        },
        occurredAt: now,
      });
      await this.audit?.record(tx, ctx, {
        action: 'sanction.recorded',
        entityType: 'SANCTION',
        entityId: sanctionId,
        after: { lenderCaseId, version: nextVersion, amount: req.amount, validUntil: req.validUntil },
        permissionUsed: 'sanction.record',
      });

      return { sanction: toSanctionDto(created) };
    });
  }

  async getSanction(ctx: RequestContext, id: string): Promise<SanctionDto> {
    this.checkReadAccess(ctx, 'sanction.read');
    const tenantId = ctx.principal.tenantId;
    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const sanction = await this.repo.findSanctionById(tx, tenantId, id);
      if (!sanction) {
        throw AppError.of('NOT_FOUND', `Approval ${id} not found`);
      }
      return toSanctionDto(sanction);
    });
  }

  async listSanctionsForCase(ctx: RequestContext, lenderCaseId: string): Promise<SanctionDto[]> {
    this.checkReadAccess(ctx, 'sanction.read');
    const tenantId = ctx.principal.tenantId;
    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const lenderCase = await this.repo.findLenderCase(tx, tenantId, lenderCaseId);
      if (!lenderCase) {
        throw AppError.of('NOT_FOUND', `Banking partner case ${lenderCaseId} not found`);
      }
      const list = await this.repo.listSanctionsByCase(tx, tenantId, lenderCaseId);
      return list.map(toSanctionDto);
    });
  }

  async listAllSanctions(
    ctx: RequestContext,
    filter?: { status?: string; limit?: number },
  ): Promise<SanctionDto[]> {
    this.checkReadAccess(ctx, 'sanction.read');
    const tenantId = ctx.principal.tenantId;
    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const list = await this.repo.listAllSanctions(tx, tenantId, filter);
      return list.map(toSanctionDto);
    });
  }

  async listAllTranches(
    ctx: RequestContext,
    filter?: { status?: string; limit?: number },
  ): Promise<DisbursementTrancheDto[]> {
    this.checkReadAccess(ctx, 'disbursement.read');
    const tenantId = ctx.principal.tenantId;
    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const list = await this.repo.listAllTranches(tx, tenantId, filter);
      return list.map(toTrancheDto);
    });
  }

  async cancelSanction(
    ctx: RequestContext,
    sanctionId: string,
    req: CancelSanctionRequest,
  ): Promise<SanctionDto> {
    this.checkPermission(ctx, 'sanction.record');
    const tenantId = ctx.principal.tenantId;

    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const sanction = await this.repo.findSanctionById(tx, tenantId, sanctionId);
      if (!sanction) {
        throw AppError.of('NOT_FOUND', `Approval ${sanctionId} not found`);
      }

      if (sanction.status !== 'ACTIVE') {
        throw AppError.of(
          'INVALID_STATE',
          `Cannot cancel approval in status ${sanction.status}; only ACTIVE loan approvals can be cancelled`,
        );
      }

      const updated = await this.repo.updateSanction(tx, {
        ...sanction,
        status: 'CANCELLED',
        cancel_reason: req.reason,
        updated_by: ctx.principal.id,
      });

      // Update lender case status to SANCTION_CANCELLED
      await this.repo.updateLenderCaseStatus(
        tx,
        tenantId,
        sanction.lender_case_id,
        'SANCTION_CANCELLED',
        ctx.principal.id,
        `Sanction cancelled: ${req.reason}`,
      );

      // Emit outbox event
      const now = new Date().toISOString();
      await this.repo.emitOutboxEvent(tx, {
        id: `evt_${ulid()}`,
        tenantId,
        eventName: 'sanction.cancelled',
        aggregateType: 'sanction',
        aggregateId: sanctionId,
        payload: {
          sanctionId,
          lenderCaseId: sanction.lender_case_id,
          reason: req.reason,
          actor: ctx.principal.id,
        },
        occurredAt: now,
      });
      await this.audit?.record(tx, ctx, {
        action: 'sanction.cancelled',
        entityType: 'SANCTION',
        entityId: sanctionId,
        before: { status: sanction.status },
        after: { status: updated.status },
        reason: req.reason,
        permissionUsed: 'sanction.record',
      });

      return toSanctionDto(updated);
    });
  }

  /** True when the document was uploaded to the application behind this banking partner case. */
  private async isProof(
    tx: Tx,
    tenantId: string,
    documentId: string,
    lenderCaseId: string,
  ): Promise<boolean> {
    const lenderCase = await this.repo.findLenderCase(tx, tenantId, lenderCaseId);
    return !!lenderCase && this.repo.isProofDocument(tx, tenantId, documentId, lenderCase.application_id);
  }

  async recordTranche(
    ctx: RequestContext,
    sanctionId: string,
    req: RecordTrancheRequest,
    idempotencyKey?: string,
  ): Promise<{ tranche: DisbursementTrancheDto; remainingSanctionAmount: number; replayed?: boolean }> {
    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      if (!idempotencyKey) return this.recordTrancheInTx(tx, ctx, sanctionId, req);

      // DEF-R11-02 / AUD-025: the same Idempotency-Key returns the first result instead of recording another tranche.
      const tenantId = ctx.principal.tenantId;
      const requestHash = createHash('sha256').update(JSON.stringify({ sanctionId, req })).digest('hex');
      const stored = await this.repo.lockAndFindIdempotent(tx, tenantId, ctx.principal.id, idempotencyKey);
      if (stored && stored.status === 'COMPLETED') {
        if (stored.requestHash !== requestHash) {
          throw AppError.of(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used for a different payout request.',
          );
        }
        const body = stored.responseBody as {
          tranche: DisbursementTrancheDto;
          remainingSanctionAmount: number;
        };
        return { ...body, replayed: true };
      }

      const result = await this.recordTrancheInTx(tx, ctx, sanctionId, req);
      await this.repo.saveIdempotent(tx, {
        tenantId,
        principalId: ctx.principal.id,
        key: idempotencyKey,
        method: 'POST',
        path: `/v1/sanctions/${sanctionId}/tranches`,
        requestHash,
        responseStatus: 201,
        responseBody: result,
        resourceRef: result.tranche.id,
      });
      return result;
    });
  }

  /**
   * The body of recordTranche, running in a transaction the caller already owns. Split out for P1-07: the MIS import
   * records tranches from a bank's sheet inside the import batch's own transaction, and opening a second one here
   * would take another pooled connection — not atomic with the batch, and able to deadlock against the row locks the
   * batch already holds.
   *
   * The disbursement.record check lives here rather than in the callers, so no entry point can reach the insert
   * without it. Recording a disbursement is a different authority from moving a status: a person who may run an
   * import is not thereby allowed to create disbursement records, and the importer turns the refusal into an
   * exception row naming the missing permission.
   */
  async recordTrancheInTx(
    tx: Tx,
    ctx: RequestContext,
    sanctionId: string,
    req: RecordTrancheRequest,
    // The payout this one replaces (voidTranche). It is marked VOIDED in the same transaction, after the replacement is
    // recorded, so the limit check below leaves its amount out.
    replacingTrancheId?: string,
  ): Promise<{ tranche: DisbursementTrancheDto; remainingSanctionAmount: number }> {
    this.checkPermission(ctx, 'disbursement.record');
    const tenantId = ctx.principal.tenantId;
    {
      const sanction = await this.repo.findSanctionById(tx, tenantId, sanctionId);
      if (!sanction) {
        throw AppError.of('NOT_FOUND', `Approval ${sanctionId} not found`);
      }

      if (sanction.status !== 'ACTIVE') {
        throw AppError.of(
          'INACTIVE_SANCTION',
          `Cannot pay out against approval in status ${sanction.status}; only ACTIVE loan approvals are eligible`,
        );
      }

      const todayStr = new Date().toISOString().slice(0, 10);
      if (sanction.valid_until < todayStr) {
        throw AppError.of('SANCTION_EXPIRED', 'Approval validity has expired');
      }

      // Remaining sanction limit calculation
      const existingTranches = await this.repo.listTranchesBySanction(tx, tenantId, sanctionId);
      const activeTotal = countedTotal(existingTranches, replacingTrancheId);

      const sanctionAmount = Number(sanction.amount);
      const remainingBefore = sanctionAmount - activeTotal;

      if (req.amount > remainingBefore) {
        throw AppError.of(
          'EXCEEDS_SANCTION',
          `Payout amount (${req.amount}) exceeds remaining approval limit (${remainingBefore.toFixed(2)})`,
        );
      }

      const nextTrancheNo =
        existingTranches.length > 0 ? Math.max(...existingTranches.map((t) => t.tranche_no)) + 1 : 1;

      // DEF-R11-01 / ADR-4D-10: UTR, loan account and bank details are not stored in the MVP, so a request that
      // carries them is refused rather than kept. The columns stay (migrations are frozen) and are always written null.
      const refusedFields = [
        ...(req.utr && req.utr.trim()
          ? [{ field: 'utr', issue: 'UTR is not stored in the MVP (ADR-4D-10).' }]
          : []),
        ...(req.loanAccountNumber && req.loanAccountNumber.trim()
          ? [
              {
                field: 'loanAccountNumber',
                issue: 'Loan account number is not stored in the MVP (ADR-4D-10).',
              },
            ]
          : []),
      ];
      if (refusedFields.length > 0) {
        throw AppError.of('VALIDATION_ERROR', 'UTR and loan account number are not accepted.', refusedFields);
      }

      if (
        req.evidenceDocumentId &&
        !(await this.isProof(tx, tenantId, req.evidenceDocumentId, sanction.lender_case_id))
      ) {
        throw AppError.of(
          'VALIDATION_ERROR',
          'The proof must be a document uploaded to this loan application.',
          [{ field: 'evidenceDocumentId', issue: 'Not a checked document on this application.' }],
        );
      }

      const trancheId = `trn_${ulid()}`;
      const now = new Date().toISOString();

      const newTrancheRow: DisbursementTrancheRow = {
        id: trancheId,
        tenant_id: tenantId,
        sanction_id: sanctionId,
        tranche_no: nextTrancheNo,
        amount: req.amount.toFixed(2),
        currency: req.currency ?? 'INR',
        disbursed_on: req.disbursedOn,
        utr_ciphertext: null,
        utr_masked: null,
        loan_account_ciphertext: null,
        loan_account_masked: null,
        evidence_document_id: req.evidenceDocumentId ?? null,
        status: 'RECORDED',
        recorded_by: ctx.principal.id,
        verified_by: null,
        verified_at: null,
        verification_comment: null,
        exception_approval_id: null,
        voided_by: null,
        void_reason: null,
        replaced_by_tranche_id: null,
        lock_version: 0,
        created_at: now,
        created_by: ctx.principal.id,
        updated_at: now,
        updated_by: ctx.principal.id,
      };

      const created = await this.repo.insertTranche(tx, newTrancheRow);
      const remainingAfter = remainingBefore - req.amount;

      // Update lender case status to PARTIALLY_DISBURSED or DISBURSED
      const newTotal = activeTotal + req.amount;
      const isFullyDisbursed = newTotal >= sanctionAmount;
      const targetCaseStatus = isFullyDisbursed ? 'DISBURSED' : 'PARTIALLY_DISBURSED';

      const lenderCase = await this.repo.findLenderCase(tx, tenantId, sanction.lender_case_id);
      if (lenderCase && lenderCase.status !== 'DISBURSED') {
        await this.repo.updateLenderCaseStatus(
          tx,
          tenantId,
          sanction.lender_case_id,
          targetCaseStatus,
          ctx.principal.id,
          `Disbursement tranche #${nextTrancheNo} recorded`,
        );

        // Application status roll-up ROLLUP-5
        await this.rollUpApplication(tx, ctx, lenderCase, 'ROLLUP-5', targetCaseStatus);
      }

      // Outbox event
      await this.repo.emitOutboxEvent(tx, {
        id: `evt_${ulid()}`,
        tenantId,
        eventName: 'disbursement.recorded',
        aggregateType: 'disbursement_tranche',
        aggregateId: trancheId,
        payload: {
          trancheId,
          sanctionId,
          trancheNo: nextTrancheNo,
          amount: req.amount,
          disbursedOn: req.disbursedOn,
          recordedBy: ctx.principal.id,
        },
        occurredAt: now,
      });
      await this.audit?.record(tx, ctx, {
        action: 'disbursement.recorded',
        entityType: 'DISBURSEMENT_TRANCHE',
        entityId: trancheId,
        after: {
          sanctionId,
          trancheNo: nextTrancheNo,
          amount: req.amount,
          disbursedOn: req.disbursedOn,
          evidenceAttached: Boolean(req.evidenceDocumentId),
        },
        permissionUsed: 'disbursement.record',
      });

      return {
        tranche: toTrancheDto(created),
        remainingSanctionAmount: remainingAfter,
      };
    }
  }

  async getTranche(ctx: RequestContext, id: string): Promise<DisbursementTrancheDto> {
    this.checkReadAccess(ctx, 'disbursement.read');
    const tenantId = ctx.principal.tenantId;
    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tranche = await this.repo.findTrancheById(tx, tenantId, id);
      if (!tranche) {
        throw AppError.of('NOT_FOUND', `Payout ${id} not found`);
      }
      return toTrancheDto(tranche);
    });
  }

  async listTranchesForSanction(ctx: RequestContext, sanctionId: string): Promise<DisbursementTrancheDto[]> {
    this.checkReadAccess(ctx, 'disbursement.read');
    const tenantId = ctx.principal.tenantId;
    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const sanction = await this.repo.findSanctionById(tx, tenantId, sanctionId);
      if (!sanction) {
        throw AppError.of('NOT_FOUND', `Approval ${sanctionId} not found`);
      }
      const list = await this.repo.listTranchesBySanction(tx, tenantId, sanctionId);
      return list.map(toTrancheDto);
    });
  }

  async verifyTranche(
    ctx: RequestContext,
    trancheId: string,
    req: VerifyTrancheRequest,
  ): Promise<DisbursementTrancheDto> {
    this.checkPermission(ctx, 'disbursement.verify');
    const tenantId = ctx.principal.tenantId;

    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tranche = await this.repo.findTrancheById(tx, tenantId, trancheId);
      if (!tranche) {
        throw AppError.of('NOT_FOUND', `Payout ${trancheId} not found`);
      }

      if (tranche.status !== 'RECORDED') {
        throw AppError.of(
          'INVALID_STATE',
          `Cannot verify payout in status ${tranche.status}; only RECORDED payouts can be verified or returned`,
        );
      }

      // Segregation of Duties (SOD-04): Recorder cannot verify own tranche
      if (tranche.recorded_by === ctx.principal.id) {
        throw AppError.of(
          'SOD_VIOLATION',
          'Segregation of duties violation: The user who recorded this payout cannot verify it',
        );
      }

      const now = new Date().toISOString();

      if (req.decision === 'VERIFY') {
        // Evidence check: an approved exception, or a proof that really is a document of this application. Checked
        // again here, so a payout recorded with free text (before the check existed) cannot be verified on it.
        if (!tranche.exception_approval_id) {
          const sanction = await this.repo.findSanctionById(tx, tenantId, tranche.sanction_id);
          const proven =
            !!tranche.evidence_document_id &&
            !!sanction &&
            (await this.isProof(tx, tenantId, tranche.evidence_document_id, sanction.lender_case_id));
          if (!proven) {
            throw AppError.of(
              'EVIDENCE_MISSING',
              'To verify, this payout needs a proof document uploaded to this application, or an approved exception.',
            );
          }
        }

        const updated = await this.repo.updateTranche(tx, {
          ...tranche,
          status: 'VERIFIED',
          verified_by: ctx.principal.id,
          verified_at: now,
          verification_comment: req.comment ?? null,
          updated_by: ctx.principal.id,
        });

        // Emit disbursement.verified (the qualifying event for commission, P2-01). The payload carries everything the
        // commission subscriber needs, so it never reaches into this module's tables.
        const commissionContext = await this.resolveCommissionContext(tx, ctx, tranche);
        await this.repo.emitOutboxEvent(tx, {
          id: `evt_${ulid()}`,
          tenantId,
          eventName: 'disbursement.verified',
          aggregateType: 'disbursement_tranche',
          aggregateId: trancheId,
          payload: {
            trancheId,
            sanctionId: tranche.sanction_id,
            trancheNo: tranche.tranche_no,
            amount: Number(tranche.amount),
            // The money value as a string. `amount` above is a float kept for existing consumers; commission sums in
            // whole paise and must not go through one.
            basisAmount: String(tranche.amount),
            currency: tranche.currency,
            verifiedBy: ctx.principal.id,
            verifiedAt: now,
            ...commissionContext,
          },
          occurredAt: now,
        });
        await this.audit?.record(tx, ctx, {
          action: 'disbursement.verified',
          entityType: 'DISBURSEMENT_TRANCHE',
          entityId: trancheId,
          before: { status: tranche.status, recordedBy: tranche.recorded_by },
          after: { status: 'VERIFIED' },
          permissionUsed: 'disbursement.verify',
        });

        return toTrancheDto(updated);
      } else {
        // Decision == 'RETURN'
        const updated = await this.repo.updateTranche(tx, {
          ...tranche,
          status: 'RETURNED',
          verification_comment: req.comment ?? null,
          updated_by: ctx.principal.id,
        });
        const steppedBackTo = await this.stepBackDisbursement(
          tx,
          ctx,
          tranche.sanction_id,
          `Payout #${tranche.tranche_no} returned at verification`,
        );
        await this.audit?.record(tx, ctx, {
          action: 'disbursement.returned',
          entityType: 'DISBURSEMENT_TRANCHE',
          entityId: trancheId,
          before: { status: tranche.status },
          after: { status: 'RETURNED', ...(steppedBackTo && { lenderCaseStatus: steppedBackTo }) },
          permissionUsed: 'disbursement.verify',
        });

        return toTrancheDto(updated);
      }
    });
  }

  async approveException(
    ctx: RequestContext,
    trancheId: string,
    req: ExceptionApprovalRequest,
  ): Promise<DisbursementTrancheDto> {
    this.checkPermission(ctx, 'disbursement.exception_approve');
    const tenantId = ctx.principal.tenantId;

    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tranche = await this.repo.findTrancheById(tx, tenantId, trancheId);
      if (!tranche) {
        throw AppError.of('NOT_FOUND', `Payout ${trancheId} not found`);
      }

      if (tranche.status !== 'RECORDED') {
        throw AppError.of(
          'INVALID_STATE',
          `Cannot approve exception for payout in status ${tranche.status}; must be RECORDED`,
        );
      }

      // Segregation of duties: nobody excuses the missing proof on their own entry.
      if (tranche.recorded_by === ctx.principal.id) {
        throw AppError.of(
          'SOD_VIOLATION',
          'You recorded this payout, so another person must approve its exception.',
        );
      }

      const exceptionApprovalId = `exa_${ulid()}`;

      const updated = await this.repo.updateTranche(tx, {
        ...tranche,
        exception_approval_id: exceptionApprovalId,
        verification_comment: `Exception approved by ${ctx.principal.id}: ${req.reason}`,
        updated_by: ctx.principal.id,
      });
      await this.audit?.record(tx, ctx, {
        action: 'disbursement.exception_approved',
        entityType: 'DISBURSEMENT_TRANCHE',
        entityId: trancheId,
        after: { exceptionApprovalId },
        reason: req.reason,
        approvalRef: exceptionApprovalId,
        permissionUsed: 'disbursement.exception_approve',
      });

      return toTrancheDto(updated);
    });
  }

  async voidTranche(
    ctx: RequestContext,
    trancheId: string,
    req: VoidTrancheRequest,
  ): Promise<{ voidedTranche: DisbursementTrancheDto; replacementTranche?: DisbursementTrancheDto }> {
    this.checkPermission(ctx, 'disbursement.record');
    const tenantId = ctx.principal.tenantId;

    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tranche = await this.repo.findTrancheById(tx, tenantId, trancheId);
      if (!tranche) {
        throw AppError.of('NOT_FOUND', `Payout ${trancheId} not found`);
      }

      if (tranche.status !== 'RECORDED' && tranche.status !== 'VERIFIED') {
        throw AppError.of(
          'INVALID_STATE',
          `Cannot cancel payout in status ${tranche.status}; only RECORDED or VERIFIED payouts can be cancelled`,
        );
      }

      let replacementDto: DisbursementTrancheDto | undefined;

      // If replacement requested, record replacement first. In the caller's transaction, not a new one:
      // recordTranche would take a second pooled connection while this transaction already holds the row locks it
      // needs, so the replacement could commit while the void below fails, leaving a replacement whose original is
      // still RECORDED and whose replaced_by_tranche_id was never set.
      if (req.createReplacement && req.replacement) {
        const result = await this.recordTrancheInTx(
          tx,
          ctx,
          tranche.sanction_id,
          req.replacement,
          tranche.id,
        );
        replacementDto = result.tranche;
      }

      const updated = await this.repo.updateTranche(tx, {
        ...tranche,
        status: 'VOIDED',
        voided_by: ctx.principal.id,
        void_reason: req.reason,
        replaced_by_tranche_id: replacementDto ? replacementDto.id : null,
        updated_by: ctx.principal.id,
      });
      const steppedBackTo = await this.stepBackDisbursement(
        tx,
        ctx,
        tranche.sanction_id,
        `Payout #${tranche.tranche_no} cancelled`,
      );
      // Finance proposes taking back any commission booked on this payout (MOD-COM). The free-text reason stays in the audit.
      await this.repo.emitOutboxEvent(tx, {
        id: `evt_${ulid()}`,
        tenantId,
        eventName: 'disbursement.voided',
        aggregateType: 'disbursement_tranche',
        aggregateId: trancheId,
        payload: {
          trancheId,
          sanctionId: tranche.sanction_id,
          previousStatus: tranche.status,
          replacedByTrancheId: replacementDto ? replacementDto.id : null,
        },
      });
      await this.audit?.record(tx, ctx, {
        action: 'disbursement.voided',
        entityType: 'DISBURSEMENT_TRANCHE',
        entityId: trancheId,
        before: { status: tranche.status },
        after: {
          status: 'VOIDED',
          replacedByTrancheId: replacementDto ? replacementDto.id : null,
          ...(steppedBackTo && { lenderCaseStatus: steppedBackTo }),
        },
        reason: req.reason,
        permissionUsed: 'disbursement.record',
      });

      return {
        voidedTranche: toTrancheDto(updated),
        replacementTranche: replacementDto,
      };
    });
  }

  async processExpiringSanctions(
    ctx: RequestContext,
    currentDate?: string,
  ): Promise<{ expiredCount: number }> {
    const tenantId = ctx.principal.tenantId;
    const dateToCheck = currentDate ?? new Date().toISOString().slice(0, 10);

    return this.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const expiring = await this.repo.findExpiringSanctions(tx, tenantId, dateToCheck);
      let count = 0;

      for (const sanction of expiring) {
        await this.repo.updateSanction(tx, {
          ...sanction,
          status: 'EXPIRED',
          updated_by: ctx.principal.id,
        });

        // Update lender case to SANCTION_EXPIRED
        await this.repo.updateLenderCaseStatus(
          tx,
          tenantId,
          sanction.lender_case_id,
          'SANCTION_EXPIRED',
          ctx.principal.id,
          'Sanction validity period expired',
        );

        // Emit outbox event
        await this.repo.emitOutboxEvent(tx, {
          id: `evt_${ulid()}`,
          tenantId,
          eventName: 'sanction.expired',
          aggregateType: 'sanction',
          aggregateId: sanction.id,
          payload: {
            sanctionId: sanction.id,
            lenderCaseId: sanction.lender_case_id,
            validUntil: sanction.valid_until,
          },
          occurredAt: new Date().toISOString(),
        });

        count++;
      }

      return { expiredCount: count };
    });
  }
}
