// P3-02 mobile PWA web push (owner: Dipanshu). Request and response shapes for /v1/me/push-subscriptions and /v1/me/push-config,
// the payload the service worker shows, and the limits. Added 2026-11-30 (additive, Contracts §15).
import { z } from 'zod';

/** A browser key in base64url (the PushSubscription.toJSON() form). */
const base64url = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/, 'must be base64url');

/** Body of POST /v1/me/push-subscriptions: what PushSubscription.toJSON() gives, plus the browser's user agent. */
export const PushSubscriptionInputSchema = z
  .object({
    endpoint: z
      .string()
      .max(1000)
      .url()
      .refine((u) => u.startsWith('https://'), 'endpoint must be https'),
    keys: z.object({ p256dh: base64url(20, 200), auth: base64url(8, 100) }).strict(),
    userAgent: z.string().max(300).nullable().optional(),
  })
  .strict();
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInputSchema>;

/** A subscription as the API returns it: never the keys, and only the push service's host, not the endpoint itself. */
export const PushSubscriptionSchema = z.object({
  id: z.string(),
  endpointHost: z.string(),
  userAgent: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type PushSubscriptionDto = z.infer<typeof PushSubscriptionSchema>;

export const PushSubscriptionListSchema = z.object({
  data: z.array(PushSubscriptionSchema),
  meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
});

/** GET /v1/me/push-config: whether the server can send push, and the VAPID public key the browser subscribes with. */
export const PushConfigSchema = z.object({
  enabled: z.boolean(),
  vapidPublicKey: z.string().nullable(),
});
export type PushConfig = z.infer<typeof PushConfigSchema>;

/** What a push carries. No names, mobiles or amounts: the lock screen is not a safe place for them. */
export const PushPayloadSchema = z.object({
  title: z.string().max(120),
  body: z.string().max(200).optional(),
  deepLink: z.string().startsWith('/'),
  tag: z.string().max(64),
});
export type PushPayload = z.infer<typeof PushPayloadSchema>;

/** A user keeps at most this many browsers; subscribing another drops their oldest. */
export const PUSH_MAX_SUBSCRIPTIONS_PER_USER = 10;
/** A tenant holds at most this many subscriptions; past it a new one is refused (429). */
export const PUSH_MAX_SUBSCRIPTIONS_PER_TENANT = 5000;
/** Pushes sent to one user in a rolling hour; past it a delivery is logged THROTTLED and not sent (the in-app notice still is). */
export const PUSH_MAX_PER_USER_PER_HOUR = 30;
/** Pushes sent in one tenant in a rolling hour. */
export const PUSH_MAX_PER_TENANT_PER_HOUR = 2000;
