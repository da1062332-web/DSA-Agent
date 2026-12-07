// P3-02 PWA runtime (owner: Dipanshu). Registers the service worker in production builds, clears every cache when the user signs
// out, refills the app shell and syncs the offline queue when they sign in, and connects the queue to the API client.
import type { Session } from '@supabase/supabase-js';
import { clearReferences } from './field-reference';
import { ApiError, apiFetch } from '../api/client';
import { getSupabase } from '../auth/supabase';
import { browserStore, type QueueItem, type QueueOwner } from './offline-queue';
import { syncQueue, type SyncDeps } from './sync';

/** The queue owner of a session: the user and the tenant from the access token (never from anything the user typed). */
export function ownerOf(session: Session | null | undefined): QueueOwner | null {
  const tenantId = session?.user?.app_metadata?.tenant_id;
  return session?.user?.id && typeof tenantId === 'string' ? { userId: session.user.id, tenantId } : null;
}

let currentOwner: QueueOwner | null = null;

/** Fills a lead's branch from the user's home branch at send time; the form offline cannot list branches. */
export async function prepareItem(
  item: QueueItem,
  loadMe = () => apiFetch<{ primaryBranchId?: string | null }>('/v1/me'),
) {
  if (item.kind !== 'LEAD' || item.body.branchId) return item;
  const me = await loadMe();
  if (!me.primaryBranchId) {
    throw new ApiError(
      'VALIDATION_ERROR',
      422,
      'Your account has no home branch, so this lead cannot be filed. Ask your administrator to set one, then retry.',
    );
  }
  return { ...item, body: { ...item.body, branchId: me.primaryBranchId } };
}

export const browserSyncDeps: SyncDeps = {
  store: browserStore(),
  owner: () => currentOwner,
  send: (path, body, idempotencyKey) => apiFetch(path, { method: 'POST', body, idempotencyKey }),
  prepare: (item) => prepareItem(item),
  isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
};

export const syncNow = () => syncQueue(browserSyncDeps);

function postToWorker(type: 'CLEAR_CACHES' | 'WARM'): void {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type });
  } catch {
    // No worker (development, or the browser has none): nothing to tell.
  }
}

/** Deletes every Cache Storage cache, from the page and through the worker (which finishes even as the page navigates away). */
export async function clearPwaCaches(): Promise<void> {
  postToWorker('CLEAR_CACHES');
  try {
    if (typeof caches !== 'undefined') {
      for (const key of await caches.keys()) await caches.delete(key);
    }
  } catch {
    // Cache Storage blocked: there is nothing stored to clear.
  }
}

/** Stops push to this browser locally; the push service then answers 410 and the API deletes the row (push-subscriber.ts). */
async function dropLocalPush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    await sub?.unsubscribe();
  } catch {
    // Push not supported or already off.
  }
}

let started = false;
/** Called once from main.tsx. */
export function startPwa(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    });
  }
  let supabase;
  try {
    supabase = getSupabase();
  } catch {
    return; // configuration error: the app shows ConfigError and there is no session to follow
  }
  const follow = (session: Session | null) => {
    const next = ownerOf(session);
    const changed = next?.userId !== currentOwner?.userId;
    currentOwner = next;
    if (next && changed) {
      postToWorker('WARM');
      void syncNow();
    }
  };
  void supabase.auth.getSession().then(({ data }) => follow(data.session));
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      currentOwner = null;
      void clearPwaCaches();
      void dropLocalPush();
      clearReferences(); // the branch and connector lists the offline lead form keeps
      return;
    }
    follow(session);
  });
  window.addEventListener('online', () => void syncNow());
}
