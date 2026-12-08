// MOD-PRV personal data breach register (owner: Vaibhav, privacy lane with Dev 1's review; migration 0176). DPDP Act 2023 s.8(6) and the
// DPDP Rules 2025: intimate the Data Protection Board without delay, give it a detailed report within 72 hours of detection, and inform
// each affected Data Principal. A DSA also tells the lenders whose customers are affected.
//   POST  /v1/data-breaches (Idem)          record a breach as soon as it is known (detectedAt defaults to now)
//   GET   /v1/data-breaches                 the register, newest detected first; cursor; status filter
//   GET   /v1/data-breaches/{id}            one breach, ETag = version
//   PATCH /v1/data-breaches/{id} (If-Match) severity, estimate, containment, notices sent, status DETECTED → CONTAINED → CLOSED
// Every route needs privacy.manage. Each notice time, once set, is kept; a closed breach cannot change. The audit names the breach and what
// changed, never the description or notes (free text).
import {
  AppError,
  boardReportDeadline,
  breachClosureGaps,
  DataBreachQuerySchema,
  RecordDataBreachSchema,
  UpdateDataBreachSchema,
  type DataBreach,
  type RequestContext,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import {
  decodeCursor,
  encodeCursor,
  idempotencyKey,
  ifMatchVersion,
  requireCtx,
  sendResource,
} from '../../http/request';
import type { ApiDeps } from '../types';

type Row = Record<string, unknown>;
const PERM = 'privacy.manage' as const;
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

const NEXT: Record<string, string[]> = {
  DETECTED: ['CONTAINED', 'CLOSED'],
  CONTAINED: ['CLOSED'],
  CLOSED: [],
};

export function toBreach(r: Row, now: Date): DataBreach {
  const deadline = boardReportDeadline(
    new Date(r.detected_at as string),
    r.board_report_at ? new Date(r.board_report_at as string) : null,
    now,
  );
  return {
    id: String(r.id),
    title: String(r.title),
    description: String(r.description),
    severity: r.severity as DataBreach['severity'],
    dataCategories: (r.data_categories as DataBreach['dataCategories']) ?? [],
    affectedEstimate: r.affected_estimate == null ? null : Number(r.affected_estimate),
    occurredAt: iso(r.occurred_at),
    detectedAt: iso(r.detected_at)!,
    status: r.status as DataBreach['status'],
    containmentNote: (r.containment_note as string | null) ?? null,
    boardIntimatedAt: iso(r.board_intimated_at),
    boardReportAt: iso(r.board_report_at),
    boardReportDueAt: deadline.dueAt.toISOString(),
    boardReportOverdue: r.status !== 'CLOSED' && deadline.overdue,
    principalsNotifiedAt: iso(r.principals_notified_at),
    lendersNotifiedAt: iso(r.lenders_notified_at),
    closureNote: (r.closure_note as string | null) ?? null,
    closedAt: iso(r.closed_at),
    version: Number(r.lock_version),
    createdBy: String(r.created_by),
    createdAt: iso(r.created_at)!,
  };
}

const notFuture = (ctx: RequestContext, field: string, value: string | undefined) => {
  if (value && new Date(value).getTime() > ctx.now.getTime() + 60_000) {
    throw AppError.of('VALIDATION_ERROR', `${field} cannot be in the future.`, [
      { field, issue: 'IN_FUTURE' },
    ]);
  }
};

export function registerDataBreachRoutes(router: Router, deps: ApiDeps): void {
  router.post('/data-breaches', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, PERM);
    const key = idempotencyKey(req);
    const input = RecordDataBreachSchema.parse(req.body);
    notFuture(ctx, 'detectedAt', input.detectedAt);
    notFuture(ctx, 'occurredAt', input.occurredAt);
    const detectedAt = input.detectedAt ? new Date(input.detectedAt) : ctx.now;
    if (input.occurredAt && new Date(input.occurredAt) > detectedAt) {
      throw AppError.of('VALIDATION_ERROR', 'occurredAt must not be after detectedAt.', [
        { field: 'occurredAt', issue: 'AFTER_DETECTION' },
      ]);
    }
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(tx, ctx, { key, method: 'POST', path: '/v1/data-breaches', body: input }, async () => {
        const id = deps.ids.next('dbr');
        const r = await sql<Row>`
          insert into data_breach (id, tenant_id, title, description, severity, data_categories, affected_estimate, occurred_at,
                                   detected_at, created_by, updated_by)
          values (${id}, ${ctx.principal.tenantId}, ${input.title}, ${input.description}, ${input.severity},
                  ${input.dataCategories}::text[], ${input.affectedEstimate ?? null}, ${input.occurredAt ?? null}::timestamptz,
                  ${detectedAt}::timestamptz, ${ctx.principal.id}, ${ctx.principal.id})
          returning *`.execute(tx);
        await deps.audit.record(tx, ctx, {
          action: 'data_breach.recorded',
          entityType: 'DATA_BREACH',
          entityId: id,
          permissionUsed: PERM,
          after: {
            severity: input.severity,
            dataCategories: input.dataCategories,
            affectedEstimate: input.affectedEstimate ?? null,
          },
        });
        return { status: 201, body: toBreach(r.rows[0]!, ctx.now), resourceRef: id };
      }),
    );
    sendResource(res, result.status, result.body as DataBreach, result.replayed);
  });

  router.get('/data-breaches', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, PERM);
    const q = DataBreachQuerySchema.parse(req.query);
    const after = decodeCursor(q.cursor);
    const page = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`
        select * from data_breach
         where true ${q.status ? sql`and status = ${q.status}` : sql``}
           ${after ? sql`and (detected_at, id) < (${after.k}::timestamptz, ${after.id})` : sql``}
         order by detected_at desc, id desc
         limit ${q.limit + 1}`.execute(tx);
      const rows = r.rows.slice(0, q.limit);
      const last = rows[rows.length - 1];
      return {
        data: rows.map((row) => toBreach(row, ctx.now)),
        meta: {
          nextCursor:
            r.rows.length > q.limit && last ? encodeCursor(iso(last.detected_at)!, String(last.id)) : null,
          limit: q.limit,
        },
      };
    });
    res.json(page);
  });

  router.get('/data-breaches/:id', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, PERM);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`select * from data_breach where id = ${String(req.params.id)}`.execute(tx);
      if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Data breach not found.');
      return toBreach(r.rows[0], ctx.now);
    });
    sendResource(res, 200, body);
  });

  router.patch('/data-breaches/:id', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, PERM);
    const version = ifMatchVersion(req);
    const input = UpdateDataBreachSchema.parse(req.body);
    for (const f of [
      'boardIntimatedAt',
      'boardReportAt',
      'principalsNotifiedAt',
      'lendersNotifiedAt',
    ] as const) {
      notFuture(ctx, f, input[f]);
    }
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const cur = (
        await sql<Row>`select * from data_breach where id = ${String(req.params.id)} for update`.execute(tx)
      ).rows[0];
      if (!cur) throw AppError.of('NOT_FOUND', 'Data breach not found.');
      if (Number(cur.lock_version) !== version) {
        throw AppError.of(
          'VERSION_CONFLICT',
          'The breach was changed by someone else. Reload and try again.',
          [{ field: 'If-Match', issue: 'STALE', meta: { currentVersion: cur.lock_version } }],
        );
      }
      if (cur.status === 'CLOSED') throw AppError.of('INVALID_STATE', 'A closed breach cannot be changed.');
      const status = input.status ?? String(cur.status);
      if (input.status && input.status !== cur.status && !NEXT[String(cur.status)]!.includes(input.status)) {
        throw AppError.of(
          'INVALID_TRANSITION',
          `A ${String(cur.status)} breach cannot move to ${input.status}.`,
        );
      }
      // A notice time, once recorded, is the record of when it went out: it is not moved later.
      for (const [field, col] of [
        ['boardIntimatedAt', 'board_intimated_at'],
        ['boardReportAt', 'board_report_at'],
        ['principalsNotifiedAt', 'principals_notified_at'],
        ['lendersNotifiedAt', 'lenders_notified_at'],
      ] as const) {
        if (input[field] && cur[col]) {
          throw AppError.of('INVALID_STATE', `${field} is already recorded and cannot be changed.`, [
            { field, issue: 'ALREADY_RECORDED' },
          ]);
        }
        if (input[field] && new Date(input[field]!) < new Date(cur.detected_at as string)) {
          throw AppError.of('VALIDATION_ERROR', `${field} cannot be before the breach was detected.`, [
            { field, issue: 'BEFORE_DETECTION' },
          ]);
        }
      }
      const next = {
        severity: input.severity ?? String(cur.severity),
        affectedEstimate:
          input.affectedEstimate !== undefined
            ? input.affectedEstimate
            : ((cur.affected_estimate as number | null) ?? null),
        containmentNote: input.containmentNote ?? (cur.containment_note as string | null) ?? null,
        boardIntimatedAt: input.boardIntimatedAt ?? iso(cur.board_intimated_at),
        boardReportAt: input.boardReportAt ?? iso(cur.board_report_at),
        principalsNotifiedAt: input.principalsNotifiedAt ?? iso(cur.principals_notified_at),
        lendersNotifiedAt: input.lendersNotifiedAt ?? iso(cur.lenders_notified_at),
        closureNote: input.closureNote ?? (cur.closure_note as string | null) ?? null,
      };
      if (status === 'CONTAINED' && !next.containmentNote) {
        throw AppError.of('VALIDATION_ERROR', 'Say how the breach was contained.', [
          { field: 'containmentNote', issue: 'REQUIRED' },
        ]);
      }
      if (status === 'CLOSED') {
        const gaps = breachClosureGaps(next);
        if (gaps.length > 0) {
          throw AppError.of(
            'INVALID_STATE',
            'Before the breach is closed, record the Board intimation, the Board report and the notice to the affected people.',
            gaps.map((g) => ({ field: g, issue: 'MISSING' })),
          );
        }
        if (!next.closureNote) {
          throw AppError.of('VALIDATION_ERROR', 'A closure note is required to close the breach.', [
            { field: 'closureNote', issue: 'REQUIRED' },
          ]);
        }
      }
      const r = await sql<Row>`
        update data_breach
           set status = ${status},
               severity = ${next.severity},
               affected_estimate = ${next.affectedEstimate},
               containment_note = ${next.containmentNote},
               board_intimated_at = ${next.boardIntimatedAt}::timestamptz,
               board_report_at = ${next.boardReportAt}::timestamptz,
               principals_notified_at = ${next.principalsNotifiedAt}::timestamptz,
               lenders_notified_at = ${next.lendersNotifiedAt}::timestamptz,
               closure_note = ${next.closureNote},
               closed_at = ${status === 'CLOSED' ? ctx.now : null}::timestamptz,
               updated_by = ${ctx.principal.id}
         where id = ${String(cur.id)} returning *`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'data_breach.updated',
        entityType: 'DATA_BREACH',
        entityId: String(cur.id),
        permissionUsed: PERM,
        before: { status: cur.status, severity: cur.severity },
        after: {
          status,
          severity: next.severity,
          noticesRecorded: Object.keys(input).filter((k) => k.endsWith('At')),
        },
      });
      return toBreach(r.rows[0]!, ctx.now);
    });
    sendResource(res, 200, body);
  });
}
