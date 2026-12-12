// apps/api/src/modules/origination/lender-cases/fees-service.ts — owner: Devyani (MOD-LNC, P4-09).
//
// A lender charges the borrower an IMD, a login fee or a processing fee before it will look at the file, and the
// case sits frozen at the bank until it is paid. This records whether it was, and the lender's own receipt reference.
//
// WHAT THIS SERVICE DELIBERATELY CANNOT DO. Under the RBI Digital Lending Directions a DSA must never collect, hold
// or route borrower loan money through its own accounts. Every method here records a payment made TO THE LENDER:
// nothing takes a payment, nothing calls a gateway, and the payment gateway stays untouched. The absence is the
// design, not an omission to be filled in later.
//
// Kept out of service.ts, which is already 1,316 lines and carries three people's merges.
//
// Two shapes for each write: a public method that opens its own transaction, and an *InTx twin that joins the
// caller's. A lender feed (P1-07's morning sheet, P4-11's API) that learns a fee was collected runs inside the
// import's transaction, and a nested withTenantTx would take a second pooled connection — not atomic with the batch,
// and able to deadlock against the locks it already holds. That is the mistake found in voidTranche during P1-07.
import {
  AppError,
  LENDER_FEE_DATED_STATUSES,
  dateOnlyToDate,
  dateToDateOnly,
  todayDateOnly,
  type AuditPort,
  type CreateLenderFeeInput,
  type LenderFeeResponse,
  type LenderFeeStatus,
  type Money,
  type RequestContext,
  type Tx,
  type TxRunner,
  type UpdateLenderFeeInput,
} from '@dsa/contracts';
import { ulid } from 'ulid';
import type { LenderFeeRepository } from './fees-repository';
import type { LenderFeeRow } from './fees-types';
import { toLenderFeeResponse } from './fees-types';

export interface LenderFeeServiceDeps {
  repository: LenderFeeRepository;
  txRunner: TxRunner;
  audit?: AuditPort;
  /** Books the reminder sweep the first time a tenant records a fee it is still waiting for. Absent in unit tests. */
  scheduleSweep?: (tx: Tx, tenantId: string) => Promise<boolean>;
}

export class LenderFeeService {
  constructor(private readonly deps: LenderFeeServiceDeps) {}

  // --------------------------------------------------------------------------
  // Guards
  // --------------------------------------------------------------------------

  /** Recording a fee is part of working the case, so it rides on the same permission as moving its status. */
  private assertWrite(ctx: RequestContext): void {
    if (!ctx.principal.grants.some((g) => g.code === 'lender_case.update_status')) {
      throw AppError.of('FORBIDDEN', 'Missing required permission: lender_case.update_status');
    }
  }

  /** Anyone who may work the case may see what the lender charged on it. */
  private assertRead(ctx: RequestContext): void {
    const allowed = ['lender_case.read', 'lender_case.update_status'];
    if (!ctx.principal.grants.some((g) => allowed.includes(g.code))) {
      throw AppError.of('FORBIDDEN', 'Missing required permission: lender_case.read');
    }
  }

  /**
   * An unknown case, another tenant's case and one outside the caller's scope are all 404: an id must not be
   * probeable by watching the status code change.
   */
  private async requireCase(tx: Tx, ctx: RequestContext, lenderCaseId: string): Promise<void> {
    const exists = await this.deps.repository.caseExists(tx, ctx.principal.tenantId, lenderCaseId);
    if (!exists) throw AppError.of('NOT_FOUND', `Banking partner case ${lenderCaseId} not found`);
  }

  /** The column has no currency, so anything but rupees would be stored as a wrong number. */
  private rupees(money: Money): string {
    if (money.currency !== 'INR') {
      throw AppError.of('VALIDATION_ERROR', 'Only INR amounts are supported here.', [
        { issue: 'UNSUPPORTED_CURRENCY', field: 'amount.currency' },
      ]);
    }
    return money.amount;
  }

  /**
   * A status that says money moved must say when, and one that says it did not must not carry a date.
   *
   * The column carries the same rule as a CHECK; applying it here turns a 23514 into a named field and a 422. It is
   * checked on the MERGED row because a PATCH may send a status without a date, or the reverse, and only the merge
   * knows both.
   *
   * A missing date is refused rather than filled in with today: a fee is very often recorded days after the borrower
   * paid it, and inventing the date would put a wrong fact in a record a lender later disputes. One consequence
   * worth knowing: a PAID fee cannot become WAIVED while it keeps its date, which is correct — money that moved and
   * came back is REFUNDED, and WAIVED is for a fee that was never paid at all.
   */
  private assertDatedStatus(status: LenderFeeStatus, paidOn: string | null): void {
    const needsDate = LENDER_FEE_DATED_STATUSES.includes(status);
    if (needsDate && paidOn === null) {
      throw AppError.of('VALIDATION_ERROR', `A ${status} fee must carry the date it reached the banking partner.`, [
        { issue: 'PAYMENT_DATE_REQUIRED', field: 'paidOn' },
      ]);
    }
    if (!needsDate && paidOn !== null) {
      throw AppError.of('VALIDATION_ERROR', `A ${status} fee has no payment date.`, [
        { issue: 'PAYMENT_DATE_NOT_ALLOWED', field: 'paidOn' },
      ]);
    }
  }

  /**
   * `audit_event.action` carries a CHECK of `^[a-z_]+\.[a-z_]+$` (migration 0002), so an action is exactly
   * `entity.verb`: one dot, lower case and underscores only. A compound noun uses an underscore, never a second
   * dot — `lender_fee.created`, not `lender_fee.record.created`, which the database rejects with 23514 and the API
   * surfaces as a 422. That cost a full manual pass on P4-10; TEST-LFEE-018 holds every action here to the pattern,
   * because the port fake accepts any string and a bad name would otherwise only fail against a real Postgres.
   */
  private async audit(
    tx: Tx,
    ctx: RequestContext,
    action: string,
    entityId: string,
    after: Record<string, unknown>,
    before?: Record<string, unknown>,
  ): Promise<void> {
    // In the same transaction as the change it describes, never after it.
    await this.deps.audit?.record(tx, ctx, {
      action,
      entityType: 'LENDER_FEE_RECORD',
      entityId,
      before,
      after,
    });
  }

  // --------------------------------------------------------------------------
  // Reading
  // --------------------------------------------------------------------------

  async listFees(ctx: RequestContext, lenderCaseId: string): Promise<{ data: LenderFeeResponse[] }> {
    this.assertRead(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      await this.requireCase(tx, ctx, lenderCaseId);
      const rows = await this.deps.repository.listByCase(tx, ctx.principal.tenantId, lenderCaseId);
      // One day for the whole list, so it cannot show one fee overdue and the next not because the clock moved
      // between two rows.
      const on = todayDateOnly(ctx.now);
      return { data: rows.map((row) => toLenderFeeResponse(row, on)) };
    });
  }

  // --------------------------------------------------------------------------
  // Writing
  // --------------------------------------------------------------------------

  async createFee(
    ctx: RequestContext,
    lenderCaseId: string,
    input: CreateLenderFeeInput,
  ): Promise<LenderFeeResponse> {
    this.assertWrite(ctx);
    return this.deps.txRunner.withTenantTx(ctx, (tx: Tx) => this.createFeeInTx(tx, ctx, lenderCaseId, input));
  }

  /** The twin a lender feed calls from inside its own transaction. The caller has already checked permission. */
  async createFeeInTx(
    tx: Tx,
    ctx: RequestContext,
    lenderCaseId: string,
    input: CreateLenderFeeInput,
  ): Promise<LenderFeeResponse> {
    await this.requireCase(tx, ctx, lenderCaseId);

    const status = input.status ?? 'EXPECTED';
    const paidOn = input.paidOn ?? null;
    this.assertDatedStatus(status, paidOn);

    const row: LenderFeeRow = {
      id: `lfee_${ulid()}`,
      tenant_id: ctx.principal.tenantId,
      lender_case_id: lenderCaseId,
      fee_type: input.feeType,
      amount: this.rupees(input.amount),
      mode: input.mode ?? null,
      receipt_ref: input.receiptRef ?? null,
      paid_on: paidOn === null ? null : dateOnlyToDate(paidOn),
      status,
      notes: input.notes ?? null,
      lock_version: 0,
      created_at: ctx.now,
      created_by: ctx.principal.id,
      updated_at: ctx.now,
      updated_by: ctx.principal.id,
    };

    const saved = await this.deps.repository.insert(tx, row);
    await this.audit(tx, ctx, 'lender_fee.created', saved.id, {
      lenderCaseId,
      feeType: row.fee_type,
      amount: row.amount,
      status: row.status,
      // The reference itself is not audited: it is the lender's, it is already on the row, and an audit payload is
      // the one place an S3-shaped string would be copied without passing the validator again.
      hasReceiptRef: row.receipt_ref !== null,
    });

    // Only a fee the DSA is still waiting for needs chasing, and recording one is the only honest signal that this
    // tenant uses fees at all. A tenant that records nothing never gets a job.
    if (saved.status === 'EXPECTED') await this.deps.scheduleSweep?.(tx, ctx.principal.tenantId);

    return toLenderFeeResponse(saved, todayDateOnly(ctx.now));
  }

  async updateFee(
    ctx: RequestContext,
    lenderCaseId: string,
    feeId: string,
    input: UpdateLenderFeeInput,
    ifMatch: number,
  ): Promise<LenderFeeResponse> {
    this.assertWrite(ctx);
    return this.deps.txRunner.withTenantTx(ctx, (tx: Tx) =>
      this.updateFeeInTx(tx, ctx, lenderCaseId, feeId, input, ifMatch),
    );
  }

  async updateFeeInTx(
    tx: Tx,
    ctx: RequestContext,
    lenderCaseId: string,
    feeId: string,
    input: UpdateLenderFeeInput,
    ifMatch: number,
  ): Promise<LenderFeeResponse> {
    const tenantId = ctx.principal.tenantId;
    const current = await this.deps.repository.find(tx, tenantId, feeId);
    // A fee that exists but hangs off another case is a 404 on this path too: the route names the case, and
    // answering 403 or 200 would both tell the caller something about an id it was not given.
    if (!current || current.lender_case_id !== lenderCaseId) {
      throw AppError.of('NOT_FOUND', `Fee ${feeId} not found on banking partner case ${lenderCaseId}`);
    }

    const status = input.status ?? current.status;
    // undefined means "leave it"; null means "clear it". Only the merge knows which date the rule should see.
    const paidOn =
      input.paidOn === undefined
        ? current.paid_on === null
          ? null
          : dateToDateOnly(current.paid_on)
        : input.paidOn;
    this.assertDatedStatus(status, paidOn);

    const updates: Partial<LenderFeeRow> = {
      fee_type: input.feeType ?? current.fee_type,
      amount: input.amount === undefined ? current.amount : this.rupees(input.amount),
      mode: input.mode === undefined ? current.mode : input.mode,
      receipt_ref: input.receiptRef === undefined ? current.receipt_ref : input.receiptRef,
      paid_on: paidOn === null ? null : dateOnlyToDate(paidOn),
      status,
      notes: input.notes === undefined ? current.notes : input.notes,
      updated_by: ctx.principal.id,
    };

    const saved = await this.deps.repository.update(tx, tenantId, feeId, ifMatch, updates);
    if (!saved) throw AppError.of('VERSION_CONFLICT', `Fee ${feeId} has changed.`);

    await this.audit(
      tx,
      ctx,
      'lender_fee.updated',
      feeId,
      { status: saved.status, amount: saved.amount, hasReceiptRef: saved.receipt_ref !== null },
      { status: current.status, amount: current.amount, hasReceiptRef: current.receipt_ref !== null },
    );

    // A fee moved back to EXPECTED starts being chased again; one that is paid, waived or refunded stops.
    if (saved.status === 'EXPECTED') await this.deps.scheduleSweep?.(tx, tenantId);

    return toLenderFeeResponse(saved, todayDateOnly(ctx.now));
  }
}
