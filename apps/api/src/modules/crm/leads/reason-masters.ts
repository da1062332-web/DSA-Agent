// apps/api/src/modules/crm/leads/reason-masters.ts — owner: Bhushan (task P4-01 of the multi-lender plan; migration 0113).
// The tenant's reason lists (why a lead was lost) and a lead's follow-up thread:
//   API-RSN-001 GET   /v1/reason-masters?type=&includeRetired=true   lead.read, application.read or settings/config.manage
//     The lists, ordered by type, sort order and label. Retired reasons only with includeRetired=true (the admin screen; old
//     leads read a retired reason by id through the thread). A tenant with no reasons at all gets the default lists first.
//   API-RSN-002 POST  /v1/reason-masters        config.manage (or settings.manage); Idempotency-Key. At most 50 per list.
//   API-RSN-003 PATCH /v1/reason-masters/{id}   config.manage (or settings.manage); If-Match. Label, active, sort order; the type
//     and code never change. Retiring keeps the reason on the leads that carry it; the last active reason of a list stays.
//   API-LEAD-018 GET  /v1/leads/{id}/enquiry-history                lead.read on the lead (scope-checked; else 404)
// Every change is audited in the same transaction. Labels are business text, never personal data, and refuse S3 values.
import {
  AppError,
  DEFAULT_REASON_MASTERS,
  REASON_TYPE_LABELS,
  ReasonMasterCreateSchema,
  ReasonMasterListQuerySchema,
  ReasonMasterPatchSchema,
  withLegacy,
  type PermissionCode,
  type ReasonMaster,
  type ReasonType,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, ifMatchVersion, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import type { LeadService } from './lead-service';
import { toEnquiryHistoryEntry } from './reasons';
import type { ReasonRow } from './repository';
import { parseInput } from './telecalling';

/** At most this many reasons per list, so the four lists fit one page of 200. */
export const MAX_REASONS_PER_TYPE = 50;

const MANAGE: PermissionCode[] = withLegacy('settings.manage');
const READ: PermissionCode[] = ['lead.read', 'application.read', ...MANAGE];

function requireAny(ctx: RequestContext, codes: PermissionCode[], name: string): void {
  if (!ctx.principal.grants.some((g) => codes.includes(g.code))) {
    throw AppError.of('FORBIDDEN', `Permission denied: ${name} required.`);
  }
}

export function toReasonMaster(r: ReasonRow): ReasonMaster {
  return {
    id: r.id,
    reasonType: r.reason_type as ReasonType,
    code: r.code,
    label: r.label,
    active: r.active,
    sortOrder: Number(r.sort_order),
    lockVersion: Number(r.lock_version),
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

/** A tenant created after migration 0113 starts with no reasons: give it the default lists, once. */
export async function ensureDefaultReasons(tx: Tx, ctx: RequestContext, deps: ApiDeps): Promise<void> {
  const any =
    await sql`select 1 from reason_master where tenant_id = ${ctx.principal.tenantId} limit 1`.execute(tx);
  if (any.rows.length) return;
  const rows = DEFAULT_REASON_MASTERS.map(
    (d) =>
      sql`(${deps.ids.next('rsn')}, ${ctx.principal.tenantId}, ${d.reasonType}, ${d.code}, ${d.label}, ${d.sortOrder},
           'SYSTEM:defaults', 'SYSTEM:defaults')`,
  );
  await sql`
    insert into reason_master (id, tenant_id, reason_type, code, label, sort_order, created_by, updated_by)
    values ${sql.join(rows)}
    on conflict on constraint reason_master_code_unique do nothing`.execute(tx);
}

export function registerReasonMasterRoutes(router: Router, deps: ApiDeps, service: LeadService): void {
  // API-RSN-001
  router.get('/reason-masters', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, READ, 'lead.read');
    const q = parseInput(ReasonMasterListQuerySchema, req.query);
    const includeRetired = q.includeRetired === 'true';
    const rows = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await ensureDefaultReasons(tx, ctx, deps);
      return (
        await sql<ReasonRow>`
          select * from reason_master
           where tenant_id = ${ctx.principal.tenantId}
             ${q.type ? sql`and reason_type = ${q.type}` : sql``}
             ${includeRetired ? sql`` : sql`and active`}
           order by reason_type, sort_order, label, id
           limit 200`.execute(tx)
      ).rows;
    });
    const data = rows.map(toReasonMaster);
    res.json({ data, meta: { nextCursor: null, limit: 200 } });
  });

  // API-RSN-002
  router.post('/reason-masters', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, MANAGE, 'config.manage');
    const key = idempotencyKey(req);
    const input = parseInput(ReasonMasterCreateSchema, req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(tx, ctx, { key, method: 'POST', path: '/v1/reason-masters', body: input }, async () => {
        await ensureDefaultReasons(tx, ctx, deps);
        const existing = (
          await sql<{ code: string }>`
            select code from reason_master
             where tenant_id = ${ctx.principal.tenantId} and reason_type = ${input.reasonType}`.execute(tx)
        ).rows;
        if (existing.some((r) => r.code === input.code)) {
          throw AppError.of('VALIDATION_ERROR', 'That code is already in this list.', [
            { field: 'code', issue: 'DUPLICATE' },
          ]);
        }
        if (existing.length >= MAX_REASONS_PER_TYPE) {
          throw AppError.of(
            'VALIDATION_ERROR',
            `The "${REASON_TYPE_LABELS[input.reasonType]}" list already has ${MAX_REASONS_PER_TYPE} reasons. Retire or rename one instead.`,
            [{ field: 'reasonType', issue: 'LIMIT_REACHED' }],
          );
        }
        const id = deps.ids.next('rsn');
        const row = (
          await sql<ReasonRow>`
            insert into reason_master (id, tenant_id, reason_type, code, label, sort_order, created_by, updated_by)
            values (${id}, ${ctx.principal.tenantId}, ${input.reasonType}, ${input.code}, ${input.label}, ${input.sortOrder},
                    ${ctx.principal.id}, ${ctx.principal.id})
            returning *`.execute(tx)
        ).rows[0]!;
        await deps.audit.record(tx, ctx, {
          action: 'reason_master.created',
          entityType: 'reason_master',
          entityId: id,
          after: {
            reasonType: input.reasonType,
            code: input.code,
            label: input.label,
            sortOrder: input.sortOrder,
          },
          permissionUsed: 'config.manage',
        });
        return { status: 201, body: toReasonMaster(row), resourceRef: id };
      }),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // API-RSN-003
  router.patch('/reason-masters/:id', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, MANAGE, 'config.manage');
    const version = ifMatchVersion(req);
    const input = parseInput(ReasonMasterPatchSchema, req.body);
    const id = String(req.params.id);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const cur = (
        await sql<ReasonRow>`
          select * from reason_master where tenant_id = ${ctx.principal.tenantId} and id = ${id} for update`.execute(
          tx,
        )
      ).rows[0];
      if (!cur) throw AppError.of('NOT_FOUND', 'Reason not found.');
      if (Number(cur.lock_version) !== version) {
        throw AppError.of(
          'VERSION_CONFLICT',
          'The reason was changed by someone else. Reload and try again.',
          [{ field: 'If-Match', issue: 'STALE', meta: { currentVersion: Number(cur.lock_version) } }],
        );
      }
      if (input.active === false && cur.active) {
        const others = await sql`
          select 1 from reason_master
           where tenant_id = ${ctx.principal.tenantId} and reason_type = ${cur.reason_type} and active and id <> ${id}
           limit 1`.execute(tx);
        if (!others.rows.length) {
          throw AppError.of(
            'VALIDATION_ERROR',
            `Keep at least one active reason in the "${REASON_TYPE_LABELS[cur.reason_type as ReasonType]}" list.`,
            [{ field: 'active', issue: 'LAST_ACTIVE' }],
          );
        }
      }
      const row = (
        await sql<ReasonRow>`
          update reason_master set
            label = ${input.label ?? cur.label},
            active = ${input.active ?? cur.active},
            sort_order = ${input.sortOrder ?? cur.sort_order},
            updated_by = ${ctx.principal.id}
          where tenant_id = ${ctx.principal.tenantId} and id = ${id}
          returning *`.execute(tx)
      ).rows[0]!;
      const action =
        input.active === false && cur.active
          ? 'reason_master.retired'
          : input.active === true && !cur.active
            ? 'reason_master.reactivated'
            : 'reason_master.updated';
      await deps.audit.record(tx, ctx, {
        action,
        entityType: 'reason_master',
        entityId: id,
        before: { label: cur.label, active: cur.active, sortOrder: Number(cur.sort_order) },
        after: { label: row.label, active: row.active, sortOrder: Number(row.sort_order) },
        permissionUsed: 'config.manage',
      });
      return toReasonMaster(row);
    });
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });

  // API-LEAD-018
  router.get('/leads/:id/enquiry-history', async (req, res) => {
    const ctx = requireCtx(req);
    const id = String(req.params.id);
    const rows = await deps.txRunner.withTenantTx(ctx, (tx) => service.listEnquiryHistory(tx, ctx, id, 200));
    res.json({ data: rows.map(toEnquiryHistoryEntry), meta: { nextCursor: null, limit: 200 } });
  });
}
