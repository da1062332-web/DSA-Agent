// P3-02 push opt-in (owner: Dipanshu). Asks the API whether push is on (GET /v1/me/push-config), subscribes this browser with the
// VAPID public key and stores it (POST /v1/me/push-subscriptions), or removes it. Android browsers support push directly; iOS only
// once the app is added to the home screen.
import type { PushConfig, PushSubscriptionDto } from '@dsa/contracts';
import { apiFetch, newIdempotencyKey } from '../api/client';

export type PushSupport = 'SUPPORTED' | 'NEEDS_INSTALL' | 'UNSUPPORTED';

/** What this browser can do. iOS Safari outside an installed home-screen app has no PushManager. */
export function pushSupport(
  w: {
    navigator?: Navigator;
    PushManager?: unknown;
    Notification?: unknown;
    matchMedia?: (q: string) => MediaQueryList;
  } = window,
): PushSupport {
  const nav = w.navigator;
  if (nav && 'serviceWorker' in nav && w.PushManager && w.Notification) return 'SUPPORTED';
  const ios = !!nav && /iPhone|iPad|iPod/.test(nav.userAgent);
  const standalone = !!w.matchMedia?.('(display-mode: standalone)').matches;
  return ios && !standalone ? 'NEEDS_INSTALL' : 'UNSUPPORTED';
}

/** The VAPID key (base64url) as the bytes PushManager.subscribe wants. */
export function vapidKeyBytes(base64url: string): Uint8Array {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const b64 = (base64url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export const fetchPushConfig = () => apiFetch<PushConfig>('/v1/me/push-config');

const SUB_KEY = 'dsa_push_subscription_id';

/** Asks permission, subscribes and registers the browser. Returns false when the user said no. */
export async function enablePush(config: PushConfig): Promise<boolean> {
  if (!config.enabled || !config.vapidPublicKey) return false;
  if ((await Notification.requestPermission()) !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidKeyBytes(config.vapidPublicKey) as BufferSource,
    }));
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  const saved = await apiFetch<PushSubscriptionDto>('/v1/me/push-subscriptions', {
    method: 'POST',
    idempotencyKey: newIdempotencyKey(),
    body: { endpoint: json.endpoint, keys: json.keys, userAgent: navigator.userAgent.slice(0, 300) },
  });
  try {
    localStorage.setItem(SUB_KEY, saved.id);
  } catch {
    // Storage blocked: turning push off later still unsubscribes the browser, and the API drops the row on the next 410.
  }
  return true;
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
  let id: string | null = null;
  try {
    id = localStorage.getItem(SUB_KEY);
    localStorage.removeItem(SUB_KEY);
  } catch {
    id = null;
  }
  if (id)
    await apiFetch(`/v1/me/push-subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(
      () => undefined,
    );
}

export async function isPushOn(): Promise<boolean> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!(await reg?.pushManager.getSubscription()) && Notification.permission === 'granted';
  } catch {
    return false;
  }
}
