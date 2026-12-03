// Customer-to-customer duplicate reviews (task P4-03, owner: Bhushan; migration 0115). A PAN saved on one customer that another active
// customer already holds is flagged by the customer profile (P1-02) with the outbox event customer.duplicate_suspected. This turns each
// such pair into one review (reason PAN), idempotent on the pair hash, shown in the same duplicate review screen as the lead pairs. A
// manager with lead.merge CONFIRMS the pair (the same person: both customers kept, never merged) or DISMISSES it, with a reason.
// Nothing is merged, and no PAN, name or other value is read or written here: ids and reasons only.
import crypto from 'node:crypto';
import {
  AppError,
  type DomainEventEnvelope,
  type DuplicateReviewResource,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';

type Row = Record<string, unknown>;

/** The canonical pair: ordered ids and the hash a pair is kept once by. */
export function customerPair(a: string, b: string): { left: string; right: string; pairHash: string } {
  const [left, right] = a < b ? [a, b] : [b, a];
  const pairHash = crypto.createHash('sha256').update(`CUSTOMER:${left}|CUSTOMER:${right}`).digest('hex');
  return { left, right, pairHash };
}

export const toCustomerReview = (r: Row): DuplicateReviewResource => ({
  id: String(r.id),
  subjectType: 'CUSTOMER',
  leftId: String(r.left_customer_id),
  rightId: String(r.right_customer_id),
  classification: 'POSSIBLE',
  matchReasons: (r.match_reasons as DuplicateReviewResource['matchReasons']) ?? [],
  status: r.status as DuplicateReviewResource['status'],
  resolution: r.status === 'CONFIRMED' ? 'CONFIRM' : r.status === 'DISMISSED' ? 'DISMISS' : null,
  survivorId: null,
  resolvedBy: (r.resolved_by as string | null) ?? null,
  resolvedAt: r.resolved_at ? new Date(String(r.resolved_at)).toISOString() : null,
  version: Number(r.lock_version),
  createdAt: new Date(String(r.created_at)).toISOString(),
});

/**
 * Opens one review per new pair (customerId with each of otherIds). A pair already reviewed, open or decided, is left as it is, so a
 * re-sent event never reopens a decision. Writes an audit event per new review and one INTERNAL dedupe result for the customer.
 * Returns the ids of the reviews it opened.
 */
export async function openCustomerReviews(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  customerId: string,
  otherIds: string[],
): Promise<string[]> {
  const opened: string[] = [];
  const others = [...new Set(otherIds.filter((id) => typeof id === 'string' && id !== customerId))].slice(
    0,
    20,
  );
  for (const other of others) {
    const { left, right, pairHash } = customerPair(customerId, other);
    const r = await sql<{ id: string }>`
      insert into customer_duplicate_review (id, tenant_id, left_customer_id, right_customer_id, match_reasons, pair_hash, created_by,
                                             updated_by)
      values (${deps.ids.next('cdr')}, ${ctx.principal.tenantId}, ${left}, ${right}, '{PAN}'::text[], ${pairHash},
              ${ctx.principal.id}, ${ctx.principal.id})
      on conflict on constraint customer_duplicate_review_pair_once do nothing
      returning id`.execute(tx);
    const id = r.rows[0]?.id;
    if (!id) continue;
    opened.push(id);
    await deps.audit.record(tx, ctx, {
      action: 'customer_duplicate_review.created',
      entityType: 'CUSTOMER_DUPLICATE_REVIEW',
      entityId: id,
      after: { leftCustomerId: left, rightCustomerId: right, matchReasons: ['PAN'] },
    });
  }
  if (opened.length > 0) {
    await sql`
      insert into dedupe_result (id, tenant_id, source, subject_type, subject_id, outcome, match_reasons, matched_ids, checked_at,
                                 recorded_by)
      values (${deps.ids.next('ddr')}, ${ctx.principal.tenantId}, 'INTERNAL', 'CUSTOMER', ${customerId}, 'MATCH', '{PAN}'::text[],
              ${others}::text[], ${ctx.now}, ${ctx.principal.id})`.execute(tx);
  }
  return opened;
}

const serviceCtx = (tenantId: string, correlationId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:customer-dedupe',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId,
  now: new Date(),
});

/**
 * Outbox subscriber for customer.duplicate_suspected. Idempotent (the pair hash), so a retried event changes nothing. A database
 * without migration 0115 (undefined table) is skipped rather than retried for ever; any other failure is thrown, so the relay retries.
 */
export function createCustomerDuplicateSubscriber(
  deps: ApiDeps,
): (ctx: RequestContext, event: DomainEventEnvelope) => Promise<void> {
  return async (relayCtx, event) => {
    if (event.type !== 'customer.duplicate_suspected' || event.subject.type !== 'CUSTOMER') return;
    const others = Array.isArray(event.data.otherCustomerIds)
      ? (event.data.otherCustomerIds as unknown[])
      : [];
    const ids = others.filter(
      (x): x is string => typeof x === 'string' && /^[a-z]{2,5}_[A-Za-z0-9_]{3,60}$/.test(x),
    );
    if (ids.length === 0) return;
    const ctx = serviceCtx(relayCtx.principal.tenantId, event.correlationId || relayCtx.correlationId);
    try {
      await deps.txRunner.withTenantTx(ctx, (tx) =>
        openCustomerReviews(deps, tx, ctx, event.subject.id, ids),
      );
    } catch (err) {
      if ((err as { code?: string } | null)?.code === '42P01') return;
      throw err;
    }
  };
}

/** Is this customer's home branch within the caller's lead.merge scope? TENANT sees all; BRANCH its branches; others none. */
async function customerInScope(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  customerId: string,
): Promise<boolean> {
  const grants = ctx.principal.grants.filter((g) => g.code === 'lead.merge');
  if (grants.some((g) => g.scope === 'TENANT')) return true;
  const branches = new Set(grants.filter((g) => g.scope === 'BRANCH').flatMap((g) => g.branchIds));
  if (branches.size === 0 && !grants.some((g) => g.scope === 'BRANCH')) return false;
  if (ctx.principal.primaryBranchId) branches.add(ctx.principal.primaryBranchId);
  const party = await deps.partyPort?.getParty(tx, customerId);
  return !!party && branches.has(party.homeBranchId);
}

/** API-LEAD-008 with subject=CUSTOMER: the customer pairs in the caller's scope (by the newer customer's home branch). */
export async function listCustomerReviews(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  q: { status: string; limit: number; after: { k: string; id: string } | null },
): Promise<{ rows: DuplicateReviewResource[]; more: boolean; last: Row | undefined }> {
  const r = await sql<Row>`
    select * from customer_duplicate_review
     where status = ${q.status} ${q.after ? sql`and (created_at, id) > (${q.after.k}::timestamptz, ${q.after.id})` : sql``}
     order by created_at, id
     limit ${q.limit * 4 + 1}`.execute(tx);
  const visible: Row[] = [];
  for (const row of r.rows) {
    if (await customerInScope(deps, tx, ctx, String(row.right_customer_id))) visible.push(row);
    if (visible.length > q.limit) break;
  }
  const rows = visible.slice(0, q.limit);
  return {
    rows: rows.map(toCustomerReview),
    more: visible.length > q.limit || r.rows.length > q.limit * 4,
    last: rows[rows.length - 1],
  };
}

/** API-LEAD-009 for a customer pair: CONFIRM (the same person; nothing merged) or DISMISS, with a reason. Never MERGE. */
export async function resolveCustomerReview(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  id: string,
  input: { action: 'MERGE' | 'DISMISS' | 'CONFIRM'; reason: string },
): Promise<DuplicateReviewResource> {
  const r = await sql<Row>`select * from customer_duplicate_review where id = ${id} for update`.execute(tx);
  const review = r.rows[0];
  if (!review || !(await customerInScope(deps, tx, ctx, String(review.right_customer_id)))) {
    throw AppError.of('NOT_FOUND', 'Duplicate review not found.');
  }
  if (input.action === 'MERGE') {
    throw AppError.of(
      'VALIDATION_ERROR',
      'Customers are never merged: confirm the pair as the same person, or dismiss it.',
      [{ field: 'action', issue: 'MERGE_NOT_ALLOWED_FOR_CUSTOMERS' }],
    );
  }
  if (review.status !== 'OPEN') throw AppError.of('INVALID_STATE', 'The review is already resolved.');
  const status = input.action === 'CONFIRM' ? 'CONFIRMED' : 'DISMISSED';
  const done = await sql<Row>`
    update customer_duplicate_review
       set status = ${status}, reason = ${input.reason}, resolved_by = ${ctx.principal.id}, resolved_at = ${ctx.now},
           updated_by = ${ctx.principal.id}
     where id = ${id} returning *`.execute(tx);
  await deps.audit.record(tx, ctx, {
    action: `customer_duplicate_review.${input.action === 'CONFIRM' ? 'confirmed' : 'dismissed'}`,
    entityType: 'CUSTOMER_DUPLICATE_REVIEW',
    entityId: id,
    before: { status: 'OPEN' },
    after: { status },
    reason: input.reason,
    permissionUsed: 'lead.merge',
  });
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload, correlation_id, chain_depth,
                              created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, 'duplicate_review.resolved', 1, 'CUSTOMER',
            ${String(review.right_customer_id)},
            ${JSON.stringify({ reviewId: id, subjectType: 'CUSTOMER', resolution: input.action })}::jsonb, ${ctx.correlationId}, 0,
            ${ctx.now})`.execute(tx);
  return toCustomerReview(done.rows[0]!);
}
