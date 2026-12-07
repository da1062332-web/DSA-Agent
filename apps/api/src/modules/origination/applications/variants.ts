// P4-04 product variants on a loan application (owner: Dipanshu; migration 0123). Balance transfer, top-up and insurance cross-sell.
//   The variant is chosen on create (API-APP-001) and edited with the other loan fields (API-APP-004): validateVariant checks it,
//   saveVariant writes it, both in the caller's transaction.
//   API-APP-VAR-001 GET    /v1/customers/{id}/top-up-candidates         the customer's disbursed applications (application.read)
//   API-APP-VAR-002 GET    /v1/applications/{id}/insurance-lines        insurance sold with the loan (application.read)
//   API-APP-VAR-003 POST   /v1/applications/{id}/insurance-lines        Idem; add a line (application.update; not on a closed file)
//   API-APP-VAR-004 DELETE /v1/applications/{id}/insurance-lines/{lineId} remove a line (application.update)
// A balance transfer never stores a loan account number (S3 rule): the request schema is strict and the lender name goes through the
// S3 text check, so either way an account number is a 422. A top-up must point at the same customer's application that is partly
// or fully disbursed; anything else, including another tenant's or an unknown id, is the same 422 (nothing about it is revealed).
import {
  AppError,
  InsuranceLineInputSchema,
  TOP_UP_PARENT_STATUSES,
  insuranceCommissionCategory,
  variantIssues,
  type BalanceTransfer,
  type BalanceTransferInput,
  type InsuranceLine,
  type ProductVariant,
  type RequestContext,
  type TopUpCandidate,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { applicationScope, loadScopedForUpdate } from './applications';
import { iso, type Row } from './db';
import { TERMINAL_STATUSES } from './schemas';

/** The most insurance lines one file holds. */
export const MAX_INSURANCE_LINES = 10;

const money = (v: unknown) => ({ amount: Number(v).toFixed(2), currency: 'INR' as const });

export interface VariantChoice {
  productVariant?: ProductVariant;
  balanceTransfer?: BalanceTransferInput | null;
  topUpOfApplicationId?: string | null;
}

/**
 * Checks a variant choice against the application it belongs to. `current` is the variant before the change (FRESH on create) and
 * `customerId` the application's customer. Returns the variant the application will have. Throws 422 VALIDATION_ERROR.
 */
export async function validateVariant(
  tx: Tx,
  ctx: RequestContext,
  choice: VariantChoice,
  app: {
    id: string | null;
    customerId: string;
    currentVariant: ProductVariant;
    currentTopUpOf: string | null;
  },
): Promise<ProductVariant> {
  const variant = choice.productVariant ?? app.currentVariant;
  // A field left out keeps what the file has; switching variant clears the other variant's detail.
  const topUp =
    choice.topUpOfApplicationId !== undefined
      ? choice.topUpOfApplicationId
      : variant === app.currentVariant
        ? app.currentTopUpOf
        : null;
  const issues = variantIssues(variant, {
    balanceTransfer:
      choice.balanceTransfer !== undefined
        ? choice.balanceTransfer
        : variant === 'BALANCE_TRANSFER' && app.currentVariant === 'BALANCE_TRANSFER'
          ? true
          : null,
    topUpOfApplicationId: topUp,
  });
  if (issues.length)
    throw AppError.of('VALIDATION_ERROR', 'The product variant details do not match the variant.', issues);
  if (variant === 'TOP_UP' && topUp) {
    const r = await sql<Row>`
      select id from loan_application
       where id = ${topUp} and tenant_id = ${ctx.principal.tenantId} and customer_id = ${app.customerId}
         and status = any(${[...TOP_UP_PARENT_STATUSES]}::text[]) and id is distinct from ${app.id}`.execute(
      tx,
    );
    if (!r.rows[0]) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'A top-up must point to a disbursed application of the same customer.',
        [{ field: 'topUpOfApplicationId', issue: 'NOT_A_DISBURSED_APPLICATION_OF_THIS_CUSTOMER' }],
      );
    }
  }
  return variant;
}

/** Writes the variant: the two loan_application columns and the balance-transfer row. Returns whether anything changed. */
export async function saveVariant(
  tx: Tx,
  ctx: RequestContext,
  deps: Pick<ApiDeps, 'ids' | 'audit'>,
  app: Row,
  variant: ProductVariant,
  choice: VariantChoice,
): Promise<boolean> {
  const applicationId = String(app.id);
  const before = (app.product_variant as ProductVariant | undefined) ?? 'FRESH';
  const topUp =
    variant !== 'TOP_UP'
      ? null
      : choice.topUpOfApplicationId !== undefined
        ? choice.topUpOfApplicationId
        : ((app.top_up_of_application_id as string | null) ?? null);
  let changed = before !== variant || (app.top_up_of_application_id ?? null) !== topUp;
  if (changed) {
    await sql`
      update loan_application set product_variant = ${variant}, top_up_of_application_id = ${topUp},
             updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
       where id = ${applicationId}`.execute(tx);
  }
  if (variant !== 'BALANCE_TRANSFER') {
    const del =
      await sql`delete from application_transfer_detail where application_id = ${applicationId}`.execute(tx);
    changed = changed || Number(del.numAffectedRows ?? 0) > 0;
  } else if (choice.balanceTransfer) {
    const bt = choice.balanceTransfer;
    await sql`
      insert into application_transfer_detail (id, tenant_id, application_id, existing_lender_name, outstanding_principal,
                                               current_emi, months_paid, created_at, created_by, updated_at, updated_by)
      values (${deps.ids.next('btd')}, ${ctx.principal.tenantId}, ${applicationId}, ${bt.existingLenderName},
              ${bt.outstandingPrincipal.amount}, ${bt.currentEmi.amount}, ${bt.monthsPaid},
              ${ctx.now}, ${ctx.principal.id}, ${ctx.now}, ${ctx.principal.id})
      on conflict (tenant_id, application_id) do update
         set existing_lender_name = excluded.existing_lender_name, outstanding_principal = excluded.outstanding_principal,
             current_emi = excluded.current_emi, months_paid = excluded.months_paid,
             updated_at = excluded.updated_at, updated_by = excluded.updated_by`.execute(tx);
    changed = true;
  }
  if (changed) {
    await emit(deps, tx, ctx, 'application.variant_changed', applicationId, { productVariant: variant });
    // The lender name and amounts are not repeated in the audit row; the variant and the top-up link are.
    await deps.audit.record(tx, ctx, {
      action: 'application.variant_changed',
      entityType: 'LOAN_APPLICATION',
      entityId: applicationId,
      before: { productVariant: before, topUpOfApplicationId: app.top_up_of_application_id ?? null },
      after: { productVariant: variant, topUpOfApplicationId: topUp },
    });
  }
  return changed;
}

/** The balance-transfer detail of one application, or null. */
export async function loadBalanceTransfer(tx: Tx, applicationId: string): Promise<BalanceTransfer | null> {
  const r =
    await sql<Row>`select * from application_transfer_detail where application_id = ${applicationId}`.execute(
      tx,
    );
  const row = r.rows[0];
  if (!row) return null;
  return {
    existingLenderName: String(row.existing_lender_name),
    outstandingPrincipal: money(row.outstanding_principal),
    currentEmi: money(row.current_emi),
    monthsPaid: Number(row.months_paid),
  };
}

const toLine = (r: Row): InsuranceLine => ({
  id: String(r.id),
  applicationId: String(r.application_id),
  insuranceType: r.insurance_type as InsuranceLine['insuranceType'],
  commissionCategory: r.commission_category as InsuranceLine['commissionCategory'],
  premium: money(r.premium),
  provider: String(r.provider),
  createdAt: iso(r.created_at),
});

/** The live insurance lines of an application, oldest first (also read by ApplicationPort for commission). */
export async function listInsuranceLines(tx: Tx, applicationId: string): Promise<InsuranceLine[]> {
  const r = await sql<Row>`
    select * from application_insurance_line
     where application_id = ${applicationId} and removed_at is null
     order by created_at, id`.execute(tx);
  return r.rows.map(toLine);
}

async function emit(
  deps: Pick<ApiDeps, 'ids'>,
  tx: Tx,
  ctx: RequestContext,
  eventType: string,
  applicationId: string,
  data: Record<string, unknown>,
): Promise<void> {
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                              correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${eventType}, 1, 'LOAN_APPLICATION', ${applicationId},
            ${JSON.stringify({ applicationId, ...data })}::jsonb, ${ctx.correlationId}, 0, ${ctx.now})`.execute(
    tx,
  );
}

async function readableApplication(tx: Tx, ctx: RequestContext, id: string): Promise<Row> {
  const r = await sql<Row>`
    select id, customer_id from loan_application
     where id = ${id} and ${applicationScope(ctx, 'application.read')}`.execute(tx);
  if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Application not found.');
  return r.rows[0];
}

function assertOpen(app: Row): void {
  if (TERMINAL_STATUSES.includes(app.status as never)) {
    throw AppError.of(
      'INVALID_STATE',
      `The application is ${String(app.status)}: insurance can no longer be changed.`,
    );
  }
}

export function registerVariantRoutes(router: Router, deps: ApiDeps): void {
  router.get('/customers/:id/top-up-candidates', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.read');
    const data = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      // The customer is looked up through the party port (MOD-CUST owns the table); unknown or another tenant's is 404.
      if (!deps.partyPort)
        throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The customer directory is not available.');
      if (!(await deps.partyPort.getParty(tx, req.params.id)))
        throw AppError.of('NOT_FOUND', 'Customer not found.');
      // The caller's own scope applies to the candidates too: a top-up can only point at a file they may see.
      const r = await sql<Row>`
        select id, product_category, requested_amount, currency, status, created_at from loan_application
         where customer_id = ${req.params.id}
           and status = any(${[...TOP_UP_PARENT_STATUSES]}::text[]) and ${applicationScope(ctx, 'application.read')}
         order by created_at desc, id desc
         limit 50`.execute(tx);
      return r.rows.map((row): TopUpCandidate => ({
        id: String(row.id),
        productCategory: String(row.product_category),
        requestedAmount: { amount: Number(row.requested_amount).toFixed(2), currency: String(row.currency) },
        status: row.status as TopUpCandidate['status'],
        createdAt: iso(row.created_at),
      }));
    });
    res.json({ data, meta: { nextCursor: null, limit: 50 } });
  });

  router.get('/applications/:id/insurance-lines', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.read');
    const data = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = await readableApplication(tx, ctx, req.params.id);
      return listInsuranceLines(tx, String(app.id));
    });
    res.json({ data, meta: { nextCursor: null, limit: MAX_INSURANCE_LINES } });
  });

  router.post('/applications/:id/insurance-lines', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.update');
    const key = idempotencyKey(req);
    const input = InsuranceLineInputSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/applications/${req.params.id}/insurance-lines`, body: input },
        async () => {
          const app = await loadScopedForUpdate(tx, ctx, 'application.update', req.params.id);
          assertOpen(app);
          if ((await listInsuranceLines(tx, String(app.id))).length >= MAX_INSURANCE_LINES) {
            throw AppError.of(
              'VALIDATION_ERROR',
              `An application can hold at most ${MAX_INSURANCE_LINES} insurance lines.`,
              [{ field: 'insuranceType', issue: 'LIMIT_REACHED' }],
            );
          }
          const id = deps.ids.next('ins');
          const r = await sql<Row>`
            insert into application_insurance_line (id, tenant_id, application_id, insurance_type, commission_category,
                                                    premium, provider, created_at, created_by)
            values (${id}, ${ctx.principal.tenantId}, ${String(app.id)}, ${input.insuranceType},
                    ${insuranceCommissionCategory(input.insuranceType)}, ${input.premium.amount}, ${input.provider},
                    ${ctx.now}, ${ctx.principal.id})
            returning *`.execute(tx);
          await emit(deps, tx, ctx, 'application.insurance_added', String(app.id), {
            insuranceLineId: id,
            commissionCategory: insuranceCommissionCategory(input.insuranceType),
          });
          await deps.audit.record(tx, ctx, {
            action: 'application.insurance_added',
            entityType: 'LOAN_APPLICATION',
            entityId: String(app.id),
            after: { insuranceLineId: id, insuranceType: input.insuranceType, premium: input.premium.amount },
            permissionUsed: 'application.update',
          });
          return { status: 201, body: toLine(r.rows[0]!), resourceRef: id };
        },
      ),
    );
    res.location(`/v1/applications/${req.params.id}/insurance-lines/${result.body.id}`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  router.delete('/applications/:id/insurance-lines/:lineId', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.update');
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = await loadScopedForUpdate(tx, ctx, 'application.update', req.params.id);
      assertOpen(app);
      const r = await sql`
        update application_insurance_line set removed_at = ${ctx.now}, removed_by = ${ctx.principal.id}
         where id = ${req.params.lineId} and application_id = ${String(app.id)} and removed_at is null`.execute(
        tx,
      );
      if (Number(r.numAffectedRows ?? 0) === 0) throw AppError.of('NOT_FOUND', 'Insurance line not found.');
      await emit(deps, tx, ctx, 'application.insurance_removed', String(app.id), {
        insuranceLineId: req.params.lineId,
      });
      await deps.audit.record(tx, ctx, {
        action: 'application.insurance_removed',
        entityType: 'LOAN_APPLICATION',
        entityId: String(app.id),
        before: { insuranceLineId: req.params.lineId },
        permissionUsed: 'application.update',
      });
    });
    res.status(204).end();
  });
}
