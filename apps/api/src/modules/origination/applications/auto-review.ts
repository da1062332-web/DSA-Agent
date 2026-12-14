// Automatic credit review of a loan file (owner: Bhushan, 2026-11-28; migration 0155).
//   GET  /v1/applications/{id}/auto-review   application.read     whether the tenant has it on, and the latest run with its checks
//   POST /v1/applications/{id}/auto-review   application.update   start a run (Idempotency-Key); 202 with the queued run
// A run is a background job (APPLICATION_AUTO_REVIEW): the worker picks it up, records each check as it finishes (each in its own
// transaction, so the screen can show them tick by tick), then, in the job's transaction and with the application locked, gathers
// the facts again and runs every check again. Only when all pass does it mark the file ready for submission (T-APP-04), writing the
// same history, outbox and audit rows as a person would, as the system. A failed check leaves the file at Credit review (HELD) for a
// person with application.review. Never decided on the client; never a personal figure in a check or a log.
import { AppError, type RequestContext, type Tx } from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { applicationScope, loadScopedForUpdate } from './applications';
import {
  AUTO_REVIEW_FLAG,
  AUTO_REVIEW_JOB,
  SECURED_CATEGORIES,
  allPass,
  plannedChecks,
  runAllChecks,
  runCheck,
  type AutoReviewCheck,
  type AutoReviewFacts,
} from './auto-review-rules';
import { primaryCustomerHasBankAccount } from './bank-account-guard';
import { iso, updateVersioned, type Row } from './db';
import { readApplicantInputs } from './eligibility-inputs';
import { writeTransition } from './transitions';
import type { ApplicationTransition } from './schemas';

export interface AutoReviewRunView {
  id: string;
  applicationId: string;
  status: 'QUEUED' | 'RUNNING' | 'APPROVED' | 'HELD' | 'FAILED';
  checks: AutoReviewCheck[];
  /** The checks still to come, so the screen can list them before they run. */
  planned: { code: string; label: string }[];
  failureReason: string | null;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

const toRun = (r: Row, productCategory: string): AutoReviewRunView => ({
  id: String(r.id),
  applicationId: String(r.application_id),
  status: r.status as AutoReviewRunView['status'],
  checks: (typeof r.checks === 'string' ? JSON.parse(r.checks) : r.checks) as AutoReviewCheck[],
  planned: plannedChecks(productCategory),
  failureReason: (r.failure_reason as string | null) ?? null,
  requestedAt: iso(r.requested_at),
  startedAt: r.started_at ? iso(r.started_at) : null,
  finishedAt: r.finished_at ? iso(r.finished_at) : null,
});

/** Whether the tenant has automatic credit review switched on (its own override, else the flag's default). */
export async function autoReviewEnabled(tx: Tx, tenantId: string): Promise<boolean> {
  const r = await sql<{ enabled: boolean }>`
    select coalesce(
      (select value from tenant_feature_flag where tenant_id = ${tenantId} and key = ${AUTO_REVIEW_FLAG}),
      (select value from feature_flag where key = ${AUTO_REVIEW_FLAG} and scope = 'TENANT'),
      false) as enabled`.execute(tx);
  return Boolean(r.rows[0]?.enabled);
}

/** What the checks look at, read fresh from the database. */
export async function gatherFacts(tx: Tx, deps: ApiDeps, app: Row): Promise<AutoReviewFacts> {
  const applicationId = String(app.id);
  const items = await sql<{ status: string }>`
    select status from checklist_item where application_id = ${applicationId} and mandatory`.execute(tx);

  const fin = await readApplicantInputs(tx, applicationId);
  let borrowerIncome =
    !!fin && (fin.verified_monthly_income_amount != null || fin.declared_monthly_income_amount != null);
  if (!borrowerIncome && deps.borrowerFinancialsPort) {
    const primary = await sql<{ customer_id: string }>`
      select customer_id from application_party
       where application_id = ${applicationId} and role = 'PRIMARY' and removed_at is null`.execute(tx);
    const id = primary.rows[0]?.customer_id ?? String(app.customer_id);
    const [profile] = await deps.borrowerFinancialsPort.getFinancials(tx, [id]);
    borrowerIncome = !!profile?.monthlyIncome;
  }

  const secured = (SECURED_CATEGORIES as readonly string[]).includes(String(app.product_category));
  const collateral = secured
    ? ((
        await sql<{ n: number }>`
          select count(*)::int as n from application_collateral
           where application_id = ${applicationId} and removed_at is null`.execute(tx)
      ).rows[0]?.n ?? 0)
    : 0;

  const match = (
    await sql<{ eligible_count: number; amount: string | null; tenure: number | null }>`
      select eligible_count, inputs->'requestedAmount'->>'amount' as amount, (inputs->>'tenureMonths')::int as tenure
        from lender_match_run where application_id = ${applicationId}
       order by evaluated_at desc, id desc limit 1`.execute(tx)
  ).rows[0];

  const hasBankAccount = await primaryCustomerHasBankAccount(
    deps,
    tx,
    applicationId,
    String(app.customer_id),
  );

  return {
    status: String(app.status),
    onHold: Boolean(app.on_hold),
    productCategory: String(app.product_category),
    requestedAmount: String(app.requested_amount),
    tenureMonths: app.tenure_months == null ? null : Number(app.tenure_months),
    mandatoryItems: items.rows,
    borrowerIncome,
    hasBankAccount,
    liveCollateral: collateral,
    latestMatch: match
      ? {
          eligibleCount: Number(match.eligible_count),
          requestedAmount: match.amount,
          tenureMonths: match.tenure,
        }
      : null,
  };
}

/** The principal the system acts as: no grants, so it can do only what this module does on its behalf. */
const systemContext = (tenantId: string, runId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:auto-review',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: `auto_review_${runId}`,
  now: new Date(),
});

/** The job: run the checks one by one, then decide with the application locked. */
export function createAutoReviewHandler(deps: ApiDeps) {
  return async (tx: Tx, tenantId: string, payload: Record<string, unknown>): Promise<void> => {
    const runId = String(payload.runId ?? '');
    const ctx = systemContext(tenantId, runId);

    // 1. Claim the run (its own transaction, so the screen sees RUNNING at once).
    const claimed = await deps.txRunner.withTenantTx(ctx, async (t) => {
      const r = await sql<Row>`
        update application_auto_review set status = 'RUNNING', started_at = now()
         where id = ${runId} and status = 'QUEUED' returning application_id`.execute(t);
      if (!r.rows[0]) return null;
      const app =
        await sql<Row>`select * from loan_application where id = ${String(r.rows[0].application_id)}`.execute(
          t,
        );
      return app.rows[0] ?? null;
    });
    if (!claimed) return; // already handled, or gone

    await sql`SAVEPOINT auto_review`.execute(tx);
    try {
      // 2. Each check, recorded as it finishes.
      const facts = await deps.txRunner.withTenantTx(ctx, (t) => gatherFacts(t, deps, claimed));
      const progress: AutoReviewCheck[] = [];
      for (const planned of plannedChecks(facts.productCategory)) {
        progress.push(runCheck(planned.code, facts));
        await deps.txRunner.withTenantTx(ctx, (t) =>
          sql`update application_auto_review set checks = ${JSON.stringify(progress)}::jsonb
               where id = ${runId}`.execute(t),
        );
      }

      // 3. Decide: lock the file, read everything again, run every check again.
      const current = (
        await sql<Row>`select * from loan_application where id = ${String(claimed.id)} for update`.execute(tx)
      ).rows[0];
      if (!current) throw new Error('The application is no longer there.');
      const enabled = await autoReviewEnabled(tx, tenantId);
      const checks = runAllChecks(await gatherFacts(tx, deps, current));
      const approve = enabled && allPass(checks);

      if (approve) {
        const after = await updateVersioned(
          tx,
          ctx.principal.id,
          'loan_application',
          current,
          Number(current.lock_version),
          {
            status: 'READY_FOR_SUBMISSION',
            last_completeness_result: 'COMPLETE',
          },
        );
        await writeTransition(deps, tx, ctx, current, after, {
          transitionCode: 'T-APP-04',
          reason: 'AUTO_REVIEW',
        } as unknown as ApplicationTransition);
      }
      await sql`
        update application_auto_review
           set status = ${approve ? 'APPROVED' : 'HELD'}, checks = ${JSON.stringify(checks)}::jsonb, finished_at = now(),
               failure_reason = ${enabled ? null : 'Automatic credit review was switched off before the run finished.'}
         where id = ${runId}`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: approve ? 'application.auto_review_approved' : 'application.auto_review_held',
        entityType: 'LOAN_APPLICATION',
        entityId: String(current.id),
        after: { runId, failed: checks.filter((c) => c.result === 'FAIL').map((c) => c.code) },
        permissionUsed: 'application.review',
      });
    } catch (err) {
      await sql`ROLLBACK TO SAVEPOINT auto_review`.execute(tx);
      const reason = (err instanceof Error ? err.message : 'The review could not finish.').slice(0, 300);
      await sql`
        update application_auto_review set status = 'FAILED', failure_reason = ${reason}, finished_at = now()
         where id = ${runId}`.execute(tx);
    }
  };
}

export function registerAutoReviewRoutes(router: Router, deps: ApiDeps): void {
  router.get('/applications/:id/auto-review', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.read');
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = (
        await sql<Row>`
          select id, product_category from loan_application
           where id = ${req.params.id} and ${applicationScope(ctx, 'application.read')}`.execute(tx)
      ).rows[0];
      if (!app) throw AppError.of('NOT_FOUND', 'Application not found.');
      const latest = (
        await sql<Row>`
          select * from application_auto_review where application_id = ${String(app.id)}
           order by requested_at desc, id desc limit 1`.execute(tx)
      ).rows[0];
      return {
        enabled: await autoReviewEnabled(tx, ctx.principal.tenantId),
        latest: latest ? toRun(latest, String(app.product_category)) : null,
      };
    });
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/applications/:id/auto-review', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.update');
    const key = idempotencyKey(req);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/applications/${req.params.id}/auto-review`, body: {} },
        async () => {
          const app = await loadScopedForUpdate(tx, ctx, 'application.update', req.params.id);
          if (!(await autoReviewEnabled(tx, ctx.principal.tenantId))) {
            throw AppError.of(
              'MODULE_NOT_ENABLED',
              'Automatic credit review is not switched on for your company.',
              [{ issue: 'FEATURE_DISABLED', meta: { flag: AUTO_REVIEW_FLAG } }],
            );
          }
          if (app.status !== 'UNDER_REVIEW') {
            throw AppError.of(
              'INVALID_STATE',
              `Automatic review runs at Credit review; the file is ${String(app.status)}.`,
            );
          }
          const open = (
            await sql<Row>`
              select * from application_auto_review
               where application_id = ${String(app.id)} and status in ('QUEUED', 'RUNNING')`.execute(tx)
          ).rows[0];
          if (open)
            return {
              status: 200,
              body: toRun(open, String(app.product_category)),
              resourceRef: String(open.id),
            };
          if (!deps.enqueueJob) {
            throw AppError.of(
              'DEPENDENCY_UNAVAILABLE',
              'Background jobs are not available, so the review cannot run.',
            );
          }
          const id = deps.ids.next('arv');
          const run = await sql<Row>`
            insert into application_auto_review (id, tenant_id, application_id, status, requested_by, requested_at)
            values (${id}, ${ctx.principal.tenantId}, ${String(app.id)}, 'QUEUED', ${ctx.principal.id}, ${ctx.now})
            returning *`.execute(tx);
          await deps.enqueueJob(tx, ctx.principal.tenantId, AUTO_REVIEW_JOB, { runId: id });
          await deps.audit.record(tx, ctx, {
            action: 'application.auto_review_requested',
            entityType: 'LOAN_APPLICATION',
            entityId: String(app.id),
            after: { runId: id },
            permissionUsed: 'application.update',
          });
          return { status: 202, body: toRun(run.rows[0]!, String(app.product_category)), resourceRef: id };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });
}
