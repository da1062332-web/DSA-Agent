// MOD-LND Lenders (owner: Dev 3; DSA Notion MODULE 14). Reads: any signed-in staff. Writes: config.manage (ROLE-TENANT-
// ADMIN, ROLE-ORG-OWNER). Every write is audited in the same transaction (Contracts §4.1).
//   API-LND-001 POST /v1/lenders (Idem)   API-LND-002 GET /v1/lenders   API-LND-003 PATCH /v1/lenders/{id} (If-Match)
//   API-LND-004 POST /v1/lenders/{id}/empanelments (Idem)   API-LND-005 PATCH /v1/empanelments/{id} (If-Match)
//   F-03 (Dipanshu): GET /v1/empanelments/expiring  agreements ending within N days (the owner's Home card). Adding or editing an agreement
//   books the nightly expiry job (empanelment-expiry.ts) for the tenant.
import { AppError, type Tx } from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql, type RawBuilder } from 'kysely';
import { idempotencyKey, ifMatchVersion, requireCtx, sendResource } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { daysUntil, ensureEmpanelmentExpiryScheduled, EXPIRY_ACTOR, indiaDate } from './empanelment-expiry';
import { iso, keysetPage, loadForUpdate, updateVersioned, type Row } from './db';
import type { Empanelment, Lender } from './schemas';
import {
  EmpanelmentCreate,
  EmpanelmentPatch,
  ExpiringEmpanelmentsQuery,
  LenderCreate,
  LenderPatch,
  ListQuery,
  type ExpiringEmpanelment,
} from './schemas';

export const toLender = (r: Row): Lender => ({
  id: String(r.id),
  name: String(r.name),
  lenderType: r.lender_type as Lender['lenderType'],
  regulatorRef: (r.regulator_ref as string | null) ?? null,
  globalLenderRef: (r.global_lender_ref as string | null) ?? null,
  status: r.status as Lender['status'],
  statusReason: (r.status_reason as string | null) ?? null,
  version: Number(r.lock_version),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

/** valid_range is stored inclusive ('[]'); an open end is an unbounded upper bound. */
/**
 * F-03: an agreement the nightly job expired (its end date passed) rather than one a person terminated. The job is the last writer of such a
 * row, because the only change the update below allows on it is a renewal or a termination, both of which overwrite updated_by.
 */
const isLapsed = (r: Row): boolean => r.status === 'EXPIRED' && r.updated_by === EXPIRY_ACTOR;

export const toEmpanelment = (r: Row): Empanelment => ({
  id: String(r.id),
  lenderId: String(r.lender_id),
  dsaCode: String(r.dsa_code),
  validFrom: String(r.valid_from),
  validTo: (r.valid_to as string | null) ?? null,
  permittedCategories: r.permitted_categories as Empanelment['permittedCategories'],
  permittedGeos: (r.permitted_geos as string[] | null) ?? [],
  agreementDocumentId: (r.agreement_document_id as string | null) ?? null,
  status: r.status as Empanelment['status'],
  lapsed: isLapsed(r),
  version: Number(r.lock_version),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

const EMPANELMENT_VIEW = sql`(
  select e.*,
         lower(e.valid_range)::text as valid_from,
         case when upper_inf(e.valid_range) then null else (upper(e.valid_range) - 1)::text end as valid_to
    from empanelment e) x`;

const snapshotLender = (r: Row) => ({
  name: r.name,
  lenderType: r.lender_type,
  status: r.status,
  statusReason: r.status_reason,
});

/** The tenant's organisation that empanelments belong to (single organisation in the MVP). */
async function activeOrganisationId(tx: Tx): Promise<string> {
  const r = await sql<{
    id: string;
  }>`select id from organisation where status = 'ACTIVE' order by created_at limit 1`.execute(tx);
  const id = r.rows[0]?.id;
  if (!id) throw AppError.of('INVALID_STATE', 'The tenant has no active organisation.');
  return id;
}

function requireAnyPermission(ctx: any, ...codes: string[]): void {
  if (ctx.principal.kind === 'SERVICE') return;
  const has = ctx.principal.grants.some((g: any) => codes.includes(g.code));
  if (!has) {
    throw AppError.of('FORBIDDEN', `One of these permissions is required: ${codes.join(', ')}.`);
  }
}

export function registerLenderRoutes(router: Router, deps: ApiDeps): void {
  router.get('/lenders', async (req, res) => {
    const ctx = requireCtx(req);
    const q = ListQuery.parse(req.query);
    const page = await deps.txRunner.withTenantTx(ctx, (tx) =>
      keysetPage(tx, {
        // Each lender with the number of its ACTIVE empanelments, for the list's Empanelments column (manual test report 2026-12-02,
        // LND-01: the column read lender.empanelments, which the list never had, so it always showed 0). Additive field.
        from: sql`(select l.*,
                          (select count(*) from empanelment e where e.lender_id = l.id and e.status = 'ACTIVE')::int as active_empanelments
                     from lender l) lender`,
        sortColumn: 'name',
        where: [
          ...(q.status ? [sql`status = ${q.status}`] : []),
          ...(q.type ? [sql`lender_type = ${q.type}`] : []),
          ...(q.q ? [sql`name ilike ${`%${q.q}%`}`] : []),
        ],
        limit: q.limit,
        cursor: q.cursor,
        map: (r) => ({ ...toLender(r), activeEmpanelments: Number(r.active_empanelments ?? 0) }),
      }),
    );
    res.json(page);
  });

  router.get('/lenders/:id', async (req, res) => {
    const ctx = requireCtx(req);
    const row = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`select * from lender where id = ${req.params.id}`.execute(tx);
      return r.rows[0];
    });
    if (!row) throw AppError.of('NOT_FOUND', 'Banking partner not found.');
    sendResource(res, 200, toLender(row));
  });

  router.post('/lenders', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(ctx, 'lender.manage', 'config.manage');
    const key = idempotencyKey(req);
    const input = LenderCreate.parse(req.body);

    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(tx, ctx, { key, method: 'POST', path: '/v1/lenders', body: input }, async () => {
        const id = deps.ids.next('lnd');
        const r = await sql<Row>`
          insert into lender (id, tenant_id, name, lender_type, regulator_ref, global_lender_ref, created_by, updated_by)
          values (${id}, ${ctx.principal.tenantId}, ${input.name}, ${input.lenderType}, ${input.regulatorRef ?? null},
                  ${input.globalLenderRef ?? null}, ${ctx.principal.id}, ${ctx.principal.id})
          returning *`.execute(tx);
        const row = r.rows[0]!;
        await deps.audit.record(tx, ctx, {
          action: 'lender.created',
          entityType: 'LENDER',
          entityId: id,
          after: snapshotLender(row),
          permissionUsed: 'config.manage',
        });
        return { status: 201, body: toLender(row), resourceRef: id };
      }),
    );
    sendResource(res, result.status, result.body, result.replayed);
  });

  router.patch('/lenders/:id', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(ctx, 'lender.manage', 'config.manage');
    const version = ifMatchVersion(req);
    const input = LenderPatch.parse(req.body);

    const lender = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const current = await loadForUpdate(tx, 'lender', req.params.id, 'Lender');
      const updated = await updateVersioned(tx, ctx.principal.id, 'lender', current, version, {
        name: input.name,
        lender_type: input.lenderType,
        regulator_ref: input.regulatorRef,
        global_lender_ref: input.globalLenderRef,
        status: input.status,
        status_reason: input.status === 'ACTIVE' ? null : input.statusReason,
      });
      const action =
        input.status && input.status !== current.status ? 'lender.status_changed' : 'lender.updated';
      await deps.audit.record(tx, ctx, {
        action,
        entityType: 'LENDER',
        entityId: String(updated.id),
        before: snapshotLender(current),
        after: snapshotLender(updated),
        reason: input.statusReason ?? undefined,
        permissionUsed: 'config.manage',
      });
      return updated;
    });
    sendResource(res, 200, toLender(lender));
  });

  router.post('/lenders/:id/empanelments', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(ctx, 'lender.manage', 'config.manage');
    const key = idempotencyKey(req);
    const input = EmpanelmentCreate.parse(req.body);

    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/lenders/${req.params.id}/empanelments`, body: input },
        async () => {
          const lender = await loadForUpdate(tx, 'lender', req.params.id, 'Lender');
          if (lender.status === 'TERMINATED') {
            throw AppError.of('INVALID_STATE', 'A terminated banking partner cannot take new empanelments.');
          }
          const organisationId = await activeOrganisationId(tx);
          const id = deps.ids.next('emp');
          await sql`
            insert into empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                     permitted_geos, agreement_document_id, created_by, updated_by)
            values (${id}, ${ctx.principal.tenantId}, ${organisationId}, ${lender.id}, ${input.dsaCode},
                    daterange(${input.validFrom}::date, ${input.validTo ?? null}::date, '[]'),
                    ${input.permittedCategories}::text[], ${JSON.stringify(input.permittedGeos ?? [])}::jsonb,
                    ${input.agreementDocumentId ?? null}, ${ctx.principal.id}, ${ctx.principal.id})`.execute(
            tx,
          );
          const r = await sql<Row>`select * from ${EMPANELMENT_VIEW} where x.id = ${id}`.execute(tx);
          const row = r.rows[0]!;
          await deps.audit.record(tx, ctx, {
            action: 'empanelment.created',
            entityType: 'EMPANELMENT',
            entityId: id,
            after: {
              lenderId: lender.id,
              dsaCode: input.dsaCode,
              validFrom: input.validFrom,
              validTo: input.validTo ?? null,
            },
            permissionUsed: 'config.manage',
          });
          // F-03: an agreement with an end date needs the nightly expiry job; booked once per tenant, in this transaction.
          if (input.validTo) await ensureEmpanelmentExpiryScheduled(tx, ctx.principal.tenantId, ctx.now);
          return { status: 201, body: toEmpanelment(row), resourceRef: id };
        },
      ),
    );
    sendResource(res, result.status, result.body, result.replayed);
  });

  // Read-only list of a lender's empanelments (any signed-in staff). Not in the spec's endpoint table; added for the
  // lender screen and documented in the OpenAPI registration.
  router.get('/lenders/:id/empanelments', async (req, res) => {
    const ctx = requireCtx(req);
    const rows = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const lender = await sql<{ id: string }>`select id from lender where id = ${req.params.id}`.execute(tx);
      if (!lender.rows[0]) throw AppError.of('NOT_FOUND', 'Banking partner not found.');
      const r = await sql<Row>`
        select x.* from ${EMPANELMENT_VIEW} where x.lender_id = ${req.params.id}
         order by x.dsa_code, x.id`.execute(tx);
      return r.rows;
    });
    res.json({ data: rows.map(toEmpanelment), meta: { nextCursor: null, limit: rows.length } });
  });

  // F-03: the ACTIVE agreements ending within `withinDays` (default 60) of today, soonest first, with the lender's name and the days left.
  // Read like the lender list (any signed-in staff); the Home card shows it to the owner. Registered before /empanelments/:id routes.
  router.get('/empanelments/expiring', async (req, res) => {
    const ctx = requireCtx(req);
    const q = ExpiringEmpanelmentsQuery.parse(req.query);
    const today = indiaDate(ctx.now);
    const rows = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`
        select x.id, x.lender_id, l.name as lender_name, x.dsa_code, x.valid_to, x.status
          from ${EMPANELMENT_VIEW} join lender l on l.id = x.lender_id
         where x.status = 'ACTIVE' and x.valid_to is not null
           and x.valid_to::date between ${today}::date and ${today}::date + ${q.withinDays}::int
         order by x.valid_to, x.id
         limit ${q.limit}`.execute(tx);
      return r.rows;
    });
    const data: ExpiringEmpanelment[] = rows.map((r) => ({
      id: String(r.id),
      lenderId: String(r.lender_id),
      lenderName: String(r.lender_name),
      dsaCode: String(r.dsa_code),
      validTo: String(r.valid_to),
      daysLeft: daysUntil(String(r.valid_to), today),
    }));
    res.json({ data, meta: { nextCursor: null, limit: q.limit } });
  });

  router.patch('/empanelments/:id', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(ctx, 'lender.manage', 'config.manage');
    const version = ifMatchVersion(req);
    const input = EmpanelmentPatch.parse(req.body);

    const emp = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const current = await loadForUpdate(tx, 'empanelment', req.params.id, 'Empanelment');
      // F-03 renewal: an agreement that lapsed (the nightly job expired it when its end date passed) comes back with a new end date after
      // today, on the same row and DSA code. Nothing else may change on a lapsed row, so the job stays its last writer until it is renewed
      // or terminated. A person's termination stays final.
      const lapsed = isLapsed(current);
      const renewing =
        lapsed &&
        typeof input.validTo === 'string' &&
        input.validTo > indiaDate(ctx.now) &&
        input.status !== 'EXPIRED';
      if (lapsed && !renewing && input.status !== 'EXPIRED') {
        throw AppError.of(
          'INVALID_TRANSITION',
          'This agreement has lapsed. Renew it with a new end date after today.',
          [{ field: 'validTo', issue: 'LAPSED_NEEDS_NEW_END_DATE' }],
        );
      }
      if (renewing && input.status === 'SUSPENDED') {
        throw AppError.of('VALIDATION_ERROR', 'A renewal makes the agreement active.', [
          { field: 'status', issue: 'RENEWAL_IS_ACTIVE' },
        ]);
      }
      // A terminated empanelment is final: its end date has been set and it cannot come back.
      if (
        !lapsed &&
        current.status === 'EXPIRED' &&
        input.status !== undefined &&
        input.status !== 'EXPIRED'
      ) {
        throw AppError.of('INVALID_TRANSITION', 'A terminated DSA code cannot be reactivated.', [
          { field: 'status', issue: 'TERMINATED_IS_FINAL' },
        ]);
      }
      const nextStatus = renewing ? 'ACTIVE' : input.status;
      // Terminating ends the empanelment today unless an end date is given.
      const today = ctx.now.toISOString().slice(0, 10);
      const endDate =
        input.validTo !== undefined ? input.validTo : input.status === 'EXPIRED' ? today : undefined;

      let validRange: RawBuilder<unknown> | undefined;
      if (endDate !== undefined) {
        // Keep the start date; only the end changes. One UPDATE, so the version moves exactly once.
        const r = await sql<{
          start: string;
        }>`select lower(valid_range)::text as start from empanelment where id = ${current.id}`.execute(tx);
        const start = r.rows[0]!.start;
        if (endDate && endDate < start) {
          throw AppError.of('VALIDATION_ERROR', 'validTo must not be before the start date.', [
            { field: 'validTo', issue: 'BEFORE_START' },
          ]);
        }
        validRange = sql`daterange(lower(valid_range), ${endDate || null}::date, '[]')`;
      }

      const statusChanged = nextStatus !== undefined && nextStatus !== current.status;
      const action = renewing
        ? 'empanelment.renewed'
        : !statusChanged
          ? 'empanelment.updated'
          : nextStatus === 'SUSPENDED'
            ? 'empanelment.deactivated'
            : nextStatus === 'EXPIRED'
              ? 'empanelment.terminated'
              : 'empanelment.reactivated';
      const updated = await updateVersioned(tx, ctx.principal.id, 'empanelment', current, version, {
        valid_range: validRange,
        permitted_categories: input.permittedCategories
          ? sql`${input.permittedCategories}::text[]`
          : undefined,
        permitted_geos: input.permittedGeos ? sql`${JSON.stringify(input.permittedGeos)}::jsonb` : undefined,
        agreement_document_id: input.agreementDocumentId,
        status: nextStatus,
      });
      await deps.audit.record(tx, ctx, {
        action,
        entityType: 'EMPANELMENT',
        entityId: String(updated.id),
        before: { status: current.status, permittedCategories: current.permitted_categories },
        after: { status: updated.status, permittedCategories: updated.permitted_categories },
        reason: input.reason ?? undefined,
        permissionUsed: 'config.manage',
      });
      const r = await sql<Row>`select * from ${EMPANELMENT_VIEW} where x.id = ${updated.id}`.execute(tx);
      // F-03: a renewal (a new end date) is what makes new reminders possible; make sure the nightly job is booked to raise them.
      if (r.rows[0]?.valid_to) await ensureEmpanelmentExpiryScheduled(tx, ctx.principal.tenantId, ctx.now);
      return r.rows[0]!;
    });
    sendResource(res, 200, toEmpanelment(emp));
  });
}
