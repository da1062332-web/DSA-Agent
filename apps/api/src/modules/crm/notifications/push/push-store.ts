// P3-02 web push storage (owner: Dipanshu; guest folder in MOD-NTF, reviewed by Dev 1). Tables push_subscription and push_delivery
// (migration 0125). Every function runs inside the caller's withTenantTx; tenant_id is also in each WHERE, RLS is the backstop.
import type { RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';

export interface StoredSubscription {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

type Row = Record<string, unknown>;
const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string).toISOString());
const toSub = (r: Row): StoredSubscription => ({
  id: String(r.id),
  userId: String(r.user_id),
  endpoint: String(r.endpoint),
  p256dh: String(r.p256dh),
  auth: String(r.auth),
  userAgent: r.user_agent == null ? null : String(r.user_agent),
  createdAt: iso(r.created_at)!,
  lastUsedAt: iso(r.last_used_at),
});

export async function listUserSubscriptions(
  tx: Tx,
  ctx: RequestContext,
  userId: string,
): Promise<StoredSubscription[]> {
  const r = await sql<Row>`
    select * from push_subscription
     where tenant_id = ${ctx.principal.tenantId} and user_id = ${userId}
     order by created_at desc, id desc`.execute(tx);
  return r.rows.map(toSub);
}

export async function findByEndpoint(
  tx: Tx,
  ctx: RequestContext,
  endpoint: string,
): Promise<StoredSubscription | null> {
  const r = await sql<Row>`
    select * from push_subscription
     where tenant_id = ${ctx.principal.tenantId} and endpoint = ${endpoint}
     for update`.execute(tx);
  return r.rows[0] ? toSub(r.rows[0]) : null;
}

export async function countTenantSubscriptions(tx: Tx, ctx: RequestContext): Promise<number> {
  const r = await sql<{ n: string }>`
    select count(*)::text as n from push_subscription where tenant_id = ${ctx.principal.tenantId}`.execute(
    tx,
  );
  return Number(r.rows[0]?.n ?? 0);
}

export async function insertSubscription(
  tx: Tx,
  ctx: RequestContext,
  s: { id: string; userId: string; endpoint: string; p256dh: string; auth: string; userAgent: string | null },
): Promise<StoredSubscription> {
  const r = await sql<Row>`
    insert into push_subscription (id, tenant_id, user_id, endpoint, p256dh, auth, user_agent, created_at)
    values (${s.id}, ${ctx.principal.tenantId}, ${s.userId}, ${s.endpoint}, ${s.p256dh}, ${s.auth}, ${s.userAgent}, ${ctx.now})
    returning *`.execute(tx);
  return toSub(r.rows[0]!);
}

/** The same browser subscribed again (new keys, or another user now signed in on it): the row moves to the caller. */
export async function replaceSubscription(
  tx: Tx,
  ctx: RequestContext,
  id: string,
  s: { userId: string; p256dh: string; auth: string; userAgent: string | null },
): Promise<StoredSubscription> {
  const r = await sql<Row>`
    update push_subscription
       set user_id = ${s.userId}, p256dh = ${s.p256dh}, auth = ${s.auth}, user_agent = ${s.userAgent}
     where tenant_id = ${ctx.principal.tenantId} and id = ${id}
    returning *`.execute(tx);
  return toSub(r.rows[0]!);
}

/** Deletes the user's subscriptions beyond the newest `keep`; returns the ids removed. */
export async function trimUserSubscriptions(
  tx: Tx,
  ctx: RequestContext,
  userId: string,
  keep: number,
): Promise<string[]> {
  const r = await sql<{ id: string }>`
    delete from push_subscription
     where tenant_id = ${ctx.principal.tenantId} and id in (
       select id from push_subscription
        where tenant_id = ${ctx.principal.tenantId} and user_id = ${userId}
        order by created_at desc, id desc
        offset ${keep})
    returning id`.execute(tx);
  return r.rows.map((x) => x.id);
}

/** Deletes one of the user's subscriptions; false when it is not theirs (or not in the tenant). */
export async function deleteUserSubscription(
  tx: Tx,
  ctx: RequestContext,
  userId: string,
  id: string,
): Promise<boolean> {
  const r = await sql`
    delete from push_subscription
     where tenant_id = ${ctx.principal.tenantId} and user_id = ${userId} and id = ${id}`.execute(tx);
  return Number(r.numAffectedRows ?? 0) > 0;
}

export async function deleteSubscriptionById(tx: Tx, ctx: RequestContext, id: string): Promise<void> {
  await sql`delete from push_subscription where tenant_id = ${ctx.principal.tenantId} and id = ${id}`.execute(
    tx,
  );
}

/** Pushes logged (sent or tried) in the hour before `now`, for one user and for the tenant. THROTTLED rows do not count. */
export async function recentDeliveryCounts(
  tx: Tx,
  ctx: RequestContext,
  userId: string,
): Promise<{ user: number; tenant: number }> {
  const since = new Date(ctx.now.getTime() - 3_600_000);
  const r = await sql<{ user_n: string; tenant_n: string }>`
    select count(*) filter (where user_id = ${userId})::text as user_n, count(*)::text as tenant_n
      from push_delivery
     where tenant_id = ${ctx.principal.tenantId} and created_at > ${since} and status <> 'THROTTLED'`.execute(
    tx,
  );
  return { user: Number(r.rows[0]?.user_n ?? 0), tenant: Number(r.rows[0]?.tenant_n ?? 0) };
}

/** Logs a delivery once per (event, subscription). Returns false when it was already logged: a retried event sends nothing. */
export async function claimDelivery(
  tx: Tx,
  ctx: RequestContext,
  d: { id: string; eventId: string; subscriptionId: string; userId: string; status: 'PENDING' | 'THROTTLED' },
): Promise<boolean> {
  const r = await sql<{ id: string }>`
    insert into push_delivery (id, tenant_id, event_id, subscription_id, user_id, status, created_at)
    values (${d.id}, ${ctx.principal.tenantId}, ${d.eventId}, ${d.subscriptionId}, ${d.userId}, ${d.status}, ${ctx.now})
    on conflict (tenant_id, event_id, subscription_id) do nothing
    returning id`.execute(tx);
  return r.rows.length > 0;
}

export async function settleDelivery(
  tx: Tx,
  ctx: RequestContext,
  deliveryId: string,
  status: 'SENT' | 'FAILED' | 'GONE',
): Promise<void> {
  await sql`update push_delivery set status = ${status}
             where tenant_id = ${ctx.principal.tenantId} and id = ${deliveryId}`.execute(tx);
}

export async function touchSubscription(tx: Tx, ctx: RequestContext, id: string): Promise<void> {
  await sql`update push_subscription set last_used_at = ${ctx.now}
             where tenant_id = ${ctx.principal.tenantId} and id = ${id}`.execute(tx);
}
