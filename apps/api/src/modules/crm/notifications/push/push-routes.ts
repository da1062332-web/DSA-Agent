// P3-02 push subscription routes (owner: Dipanshu; guest folder in MOD-NTF, reviewed by Dev 1). Mounted under /v1 by the
// notifications router.
//   API-PUSH-001 GET    /v1/me/push-config               whether push is on, and the VAPID public key to subscribe with
//   API-PUSH-002 GET    /v1/me/push-subscriptions        the caller's own subscriptions (no keys, endpoint host only)
//   API-PUSH-003 POST   /v1/me/push-subscriptions        Idem; subscribe this browser (same endpoint again replaces the row)
//   API-PUSH-004 DELETE /v1/me/push-subscriptions/{id}   unsubscribe; another user's or tenant's id is 404
// Any signed-in staff user: these act only on the caller's own rows, so no permission code applies (like PATCH /v1/me).
// Limits: a user keeps their newest PUSH_MAX_SUBSCRIPTIONS_PER_USER browsers; a tenant past PUSH_MAX_SUBSCRIPTIONS_PER_TENANT gets 429.
import {
  AppError,
  PUSH_MAX_SUBSCRIPTIONS_PER_TENANT,
  PUSH_MAX_SUBSCRIPTIONS_PER_USER,
  PushSubscriptionInputSchema,
  type PushConfig,
  type PushSubscriptionDto,
} from '@dsa/contracts';
import type { Router } from 'express';
import type { ZodError } from 'zod';
import { idempotencyKey, requireCtx } from '../../../../http/request';
import type { ApiDeps } from '../../../types';
import {
  countTenantSubscriptions,
  deleteUserSubscription,
  findByEndpoint,
  insertSubscription,
  listUserSubscriptions,
  replaceSubscription,
  trimUserSubscriptions,
  type StoredSubscription,
} from './push-store';
import type { VapidConfig } from './push-transport';

const hostOf = (endpoint: string) => {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'unknown';
  }
};

export const toPushDto = (s: StoredSubscription): PushSubscriptionDto => ({
  id: s.id,
  endpointHost: hostOf(s.endpoint),
  userAgent: s.userAgent,
  createdAt: s.createdAt,
  lastUsedAt: s.lastUsedAt,
});

const validation = (err: ZodError) =>
  AppError.of(
    'VALIDATION_ERROR',
    'The push subscription is not valid.',
    err.issues.map((i) => ({ field: i.path.join('.') || 'body', issue: i.message })),
  );

export function registerPushRoutes(router: Router, deps: ApiDeps, vapid: VapidConfig | null): void {
  router.get('/me/push-config', (req, res) => {
    requireCtx(req);
    const body: PushConfig = { enabled: vapid !== null, vapidPublicKey: vapid?.publicKey ?? null };
    res.json(body);
  });

  router.get('/me/push-subscriptions', async (req, res) => {
    const ctx = requireCtx(req);
    const rows = await deps.txRunner.withTenantTx(ctx, (tx) =>
      listUserSubscriptions(tx, ctx, ctx.principal.id),
    );
    res.json({
      data: rows.map(toPushDto),
      meta: { nextCursor: null, limit: PUSH_MAX_SUBSCRIPTIONS_PER_USER },
    });
  });

  router.post('/me/push-subscriptions', async (req, res) => {
    const ctx = requireCtx(req);
    idempotencyKey(req);
    const parsed = PushSubscriptionInputSchema.safeParse(req.body);
    if (!parsed.success) throw validation(parsed.error);
    const input = parsed.data;
    const fields = {
      userId: ctx.principal.id,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      userAgent: input.userAgent ?? null,
    };

    const { sub, created } = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const existing = await findByEndpoint(tx, ctx, input.endpoint);
      let sub: StoredSubscription;
      let created = false;
      if (existing) {
        sub = await replaceSubscription(tx, ctx, existing.id, fields);
      } else {
        if ((await countTenantSubscriptions(tx, ctx)) >= PUSH_MAX_SUBSCRIPTIONS_PER_TENANT) {
          throw AppError.of(
            'RATE_LIMITED',
            'This organisation has reached its limit of push subscriptions.',
            [{ field: 'endpoint', issue: 'TENANT_LIMIT' }],
          );
        }
        sub = await insertSubscription(tx, ctx, {
          id: deps.ids.next('psb'),
          endpoint: input.endpoint,
          ...fields,
        });
        created = true;
      }
      const dropped = await trimUserSubscriptions(tx, ctx, ctx.principal.id, PUSH_MAX_SUBSCRIPTIONS_PER_USER);
      // The audit row names the push service host only: the endpoint is a capability URL and the keys are secrets.
      await deps.audit.record(tx, ctx, {
        action: created ? 'push_subscription.created' : 'push_subscription.renewed',
        entityType: 'push_subscription',
        entityId: sub.id,
        after: { endpointHost: hostOf(sub.endpoint), replacedOldest: dropped.length },
      });
      return { sub, created };
    });
    res.status(created ? 201 : 200).json(toPushDto(sub));
  });

  router.delete('/me/push-subscriptions/:id', async (req, res) => {
    const ctx = requireCtx(req);
    const id = String(req.params.id);
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      if (!(await deleteUserSubscription(tx, ctx, ctx.principal.id, id))) {
        throw AppError.of('NOT_FOUND', 'Push subscription not found.');
      }
      await deps.audit.record(tx, ctx, {
        action: 'push_subscription.deleted',
        entityType: 'push_subscription',
        entityId: id,
      });
    });
    res.status(204).end();
  });
}
