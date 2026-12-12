// Lender dedupe answers on a lender case (task P4-03, owner: Bhushan; migration 0115).
//   API-DDP-001 POST /v1/lender-cases/{id}/dedupe-results   lender_case.update_status; Idempotency-Key; the lender's dedupe answer
//   API-DDP-002 GET  /v1/lender-cases/{id}/dedupe-results   lender_case.read; every match for the deal: this case's lender answers and
//                                                           the CRM's own matches for the application's customer and its lead
// The lender is the case's own. The lender's reference is masked before it is stored (asterisks and at most its last four
// characters); it is never stored, logged, audited or returned in full. An unknown, other-tenant or out-of-scope case is a 404.
import crypto from 'node:crypto';
import {
  AppError,
  LenderDedupeResultCreateSchema,
  maskLenderReference,
  withLegacy,
  type DedupeResult,
  type PermissionCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';

type Row = Record<string, unknown>;
/** Checked a little ahead of the server clock at most, so a lender's answer is never dated in the future. */
const CLOCK_SKEW_MS = 5 * 60_000;

export const toDedupeResult = (r: Row): DedupeResult => ({
  id: String(r.id),
  source: r.source as DedupeResult['source'],
  subjectType: r.subject_type as DedupeResult['subjectType'],
  subjectId: String(r.subject_id),
  lenderCaseId: (r.lender_case_id as string | null) ?? null,
  lenderId: (r.lender_id as string | null) ?? null,
  outcome: r.outcome as DedupeResult['outcome'],
  matchReasons: (r.match_reasons as DedupeResult['matchReasons']) ?? [],
  matchedIds: (r.matched_ids as string[]) ?? [],
  referenceMasked: (r.reference_masked as string | null) ?? null,
  note: (r.note as string | null) ?? null,
  checkedAt: new Date(String(r.checked_at)).toISOString(),
  recordedBy: String(r.recorded_by),
});

function requireAny(ctx: RequestContext, codes: PermissionCode[]): void {
  if (ctx.principal.kind === 'SERVICE') return;
  if (!ctx.principal.grants.some((g) => codes.includes(g.code))) {
    throw AppError.of('FORBIDDEN', `Permission denied: ${codes[0]} required.`);
  }
}

/** The branch scope of the same codes: TENANT sees every case, BRANCH the cases of its branches. Out of scope reads as unknown. */
function inBranchScope(ctx: RequestContext, codes: PermissionCode[], branchId: string): boolean {
  if (ctx.principal.kind === 'SERVICE') return true;
  const grants = ctx.principal.grants.filter((g) => codes.includes(g.code));
  if (grants.some((g) => g.scope === 'TENANT')) return true;
  const branches = new Set(grants.filter((g) => g.scope === 'BRANCH').flatMap((g) => g.branchIds));
  if (grants.some((g) => g.scope === 'BRANCH') && ctx.principal.primaryBranchId)
    branches.add(ctx.principal.primaryBranchId);
  return branches.has(branchId);
}

/** The case and its application, or 404 when the case is unknown here or outside the caller's scope. */
async function caseInScope(deps: ApiDeps, tx: Tx, ctx: RequestContext, id: string, codes: PermissionCode[]) {
  const r = await sql<Row>`
    select id, application_id, lender_id, status from lender_case
     where tenant_id = ${ctx.principal.tenantId} and id = ${id}`.execute(tx);
  const lc = r.rows[0];
  if (!lc) throw AppError.of('NOT_FOUND', `Banking partner case '${id}' not found.`);
  if (!deps.applicationPort) throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Applications are not available.');
  const app = await deps.applicationPort.getApplicationSummary(tx, ctx, String(lc.application_id));
  if (!app || !inBranchScope(ctx, codes, app.branchId)) {
    throw AppError.of('NOT_FOUND', `Banking partner case '${id}' not found.`);
  }
  return { lc, app };
}

export function registerDedupeResultRoutes(router: Router, deps: ApiDeps): void {
  // API-DDP-001
  router.post('/lender-cases/:id/dedupe-results', async (req, res) => {
    const ctx = requireCtx(req);
    const codes: PermissionCode[] = ['lender_case.update_status'];
    requireAny(ctx, codes);
    const key = idempotencyKey(req);
    const input = LenderDedupeResultCreateSchema.parse(req.body ?? {});
    const id = String(req.params.id);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        // The reference never reaches the idempotency table: only its hash is part of the request identity.
        {
          key,
          method: 'POST',
          path: `/v1/lender-cases/${id}/dedupe-results`,
          body: {
            ...input,
            lenderReference: input.lenderReference
              ? crypto.createHash('sha256').update(input.lenderReference).digest('hex')
              : undefined,
          },
        },
        async () => {
          const { lc } = await caseInScope(deps, tx, ctx, id, codes);
          if (lc.status === 'WITHDRAWN') {
            throw AppError.of('INVALID_STATE', 'A withdrawn banking partner case takes no duplicate check answer.');
          }
          const checkedAt = input.checkedAt ? new Date(input.checkedAt) : ctx.now;
          if (checkedAt.getTime() > ctx.now.getTime() + CLOCK_SKEW_MS) {
            throw AppError.of('VALIDATION_ERROR', 'The duplicate check cannot be dated in the future.', [
              { field: 'checkedAt', issue: 'IN_FUTURE' },
            ]);
          }
          const referenceMasked = input.lenderReference ? maskLenderReference(input.lenderReference) : null;
          const resultId = deps.ids.next('ddr');
          const r = await sql<Row>`
            insert into dedupe_result (id, tenant_id, source, subject_type, subject_id, lender_case_id, lender_id, outcome,
                                       reference_masked, note, checked_at, recorded_by)
            values (${resultId}, ${ctx.principal.tenantId}, 'LENDER', 'LENDER_CASE', ${id}, ${id}, ${String(lc.lender_id)},
                    ${input.outcome}, ${referenceMasked}, ${input.note ?? null}, ${checkedAt}, ${ctx.principal.id})
            returning *`.execute(tx);
          await deps.audit.record(tx, ctx, {
            action: 'lender_case.dedupe_recorded',
            entityType: 'LENDER_CASE',
            entityId: id,
            after: {
              dedupeResultId: resultId,
              lenderId: lc.lender_id,
              outcome: input.outcome,
              referenceMasked,
            },
            permissionUsed: 'lender_case.update_status',
          });
          await sql`
            insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload, correlation_id,
                                      chain_depth, created_at)
            values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, 'lender_case.dedupe_recorded', 1, 'LENDER_CASE', ${id},
                    ${JSON.stringify({ lenderCaseId: id, lenderId: lc.lender_id, dedupeResultId: resultId, outcome: input.outcome })}::jsonb,
                    ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
          return { status: 201, body: toDedupeResult(r.rows[0]!), resourceRef: resultId };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // API-DDP-002
  router.get('/lender-cases/:id/dedupe-results', async (req, res) => {
    const ctx = requireCtx(req);
    const codes = withLegacy('lender_case.read');
    requireAny(ctx, codes);
    const id = String(req.params.id);
    const data = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const { app } = await caseInScope(deps, tx, ctx, id, codes);
      const r = await sql<Row>`
        select * from dedupe_result
         where (subject_type = 'LENDER_CASE' and subject_id = ${id})
            or (subject_type = 'CUSTOMER' and subject_id = ${app.customerId})
            ${app.leadId ? sql`or (subject_type = 'LEAD' and subject_id = ${app.leadId})` : sql``}
         order by checked_at desc, id desc
         limit 100`.execute(tx);
      return r.rows.map(toDedupeResult);
    });
    res.json({ data });
  });
}
