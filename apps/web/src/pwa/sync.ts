// P3-02 offline sync (owner: Dipanshu). Sends the signed-in user's waiting items, oldest first, each with the Idempotency-Key it was
// queued with. One sync runs at a time: a second call while one is running waits for it instead of sending the same items again.
//   success                     → the item is removed (an activity waiting on it gets the new lead's id)
//   no network (status 0)       → stop; everything stays WAITING for the next try
//   401, 429 or 5xx             → stop; the item stays WAITING (session refresh, rate limit or outage)
//   409 IDEMPOTENCY_IN_PROGRESS → stop; the first attempt is still being processed
//   any other 4xx               → the item is FAILED with the API's message, shown in the sync list to edit, retry or delete
// The user may edit or delete an item only while it cannot exist on the server (offline-queue.ts canChange). An edited item gets a
// new Idempotency-Key, since it is a different request. Sending, editing and deleting take turns, so an edit is never overwritten.
import { ApiError, errorText } from '../api/client';
import {
  canChange,
  itemsFor,
  newIdempotencyKey,
  notifyQueueChange,
  type QueueItem,
  type QueueOwner,
  type QueueStore,
} from './offline-queue';

export interface SyncDeps {
  store: QueueStore;
  owner: () => QueueOwner | null;
  /** POSTs the body with the given Idempotency-Key and returns the response body. */
  send: (path: string, body: Record<string, unknown>, idempotencyKey: string) => Promise<unknown>;
  /** Fills what the form could not know offline (the lead's branch). May throw an ApiError like send. */
  prepare?: (item: QueueItem) => Promise<QueueItem>;
  /** True when the device itself says it has no network: nothing is attempted, so waiting items stay editable. */
  isOffline?: () => boolean;
}

export interface SyncResult {
  sent: number;
  failed: number;
  waiting: number;
}

const isTransient = (err: unknown) =>
  !(err instanceof ApiError) ||
  err.httpStatus === 0 ||
  err.httpStatus === 401 ||
  err.httpStatus === 429 ||
  err.httpStatus >= 500 ||
  err.code === 'IDEMPOTENCY_IN_PROGRESS' ||
  err.code === 'DEPENDENCY_UNAVAILABLE';

const createdId = (res: unknown): string | null => {
  const r = res as { id?: unknown; lead?: { id?: unknown } } | undefined;
  const id = r?.id ?? r?.lead?.id;
  return typeof id === 'string' ? id : null;
};

const PARENT_FAILED = 'The lead this activity belongs to could not be saved.';

/** Refused before the server did anything with the request, so it cannot have created the record. */
const notProcessed = (err: unknown) =>
  err instanceof ApiError && (err.httpStatus === 401 || err.httpStatus === 429);

let tail: Promise<unknown> = Promise.resolve();
/** Runs one queue operation at a time, across tabs where the browser has Web Locks. */
function exclusive<T>(op: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('dsa-offline-queue', op) as Promise<T>;
  }
  const next = tail.then(op, op);
  tail = next.catch(() => undefined);
  return next;
}

const held = new Set<string>();
/** Keeps an item from being sent while the user is editing it. Returns the release. Kept in memory: closing the app releases it. */
export function holdItem(id: string): () => void {
  held.add(id);
  return () => void held.delete(id);
}

let running: Promise<SyncResult> | null = null;

export function syncQueue(deps: SyncDeps): Promise<SyncResult> {
  if (!running) running = exclusive(() => drain(deps)).finally(() => (running = null));
  return running;
}

async function drain(deps: SyncDeps): Promise<SyncResult> {
  const owner = deps.owner();
  let sent = 0;
  let failed = 0;
  const tried = new Set<string>();
  for (;;) {
    // Read the queue afresh each round: sending a lead unblocks the activities waiting on it.
    const items = await itemsFor(deps.store, owner);
    for (const child of items.filter((i) => i.status === 'WAITING' && i.dependsOn)) {
      const parent = items.find((p) => p.id === child.dependsOn);
      if (!parent || parent.status === 'FAILED') {
        await deps.store.put({ ...child, status: 'FAILED', lastError: PARENT_FAILED });
        failed++;
        notifyQueueChange();
      }
    }
    if (deps.isOffline?.()) break;
    const current = items.find(
      (i) => i.status === 'WAITING' && !i.dependsOn && !tried.has(i.id) && !held.has(i.id),
    );
    if (!current) break;
    tried.add(current.id);
    const sentBefore = current.maybeSent ?? current.attempts > 0;
    let item: QueueItem = { ...current, attempts: current.attempts + 1, maybeSent: sentBefore };
    let sending = false;
    try {
      if (deps.prepare) item = await deps.prepare(item);
      // The prepared body is kept, so every retry sends exactly the same request. Marked as possibly sent before it leaves, so an
      // app closed in the middle of sending does not offer to edit it.
      await deps.store.put({ ...item, maybeSent: true });
      sending = true;
      const res = await deps.send(item.path, item.body, item.idempotencyKey);
      await deps.store.delete(item.id);
      sent++;
      const id = createdId(res);
      if (item.kind === 'LEAD' && id) {
        for (const child of (await itemsFor(deps.store, owner)).filter((i) => i.dependsOn === item.id)) {
          await deps.store.put({
            ...child,
            dependsOn: null,
            body: { ...child.body, subjectType: 'LEAD', subjectId: id },
          });
        }
      }
      notifyQueueChange();
    } catch (err) {
      if (isTransient(err)) {
        const maybeSent = sentBefore || (sending && !notProcessed(err));
        await deps.store.put({ ...item, maybeSent, lastError: err instanceof Error ? errorText(err) : null });
        notifyQueueChange();
        break;
      }
      await deps.store.put({ ...item, status: 'FAILED', maybeSent: false, lastError: errorText(err) });
      failed++;
      notifyQueueChange();
    }
  }
  const left = await itemsFor(deps.store, owner);
  return { sent, failed, waiting: left.filter((i) => i.status === 'WAITING').length };
}

/** Activities that failed only because their lead did, back in the queue with it. */
async function requeueChildren(store: QueueStore, owner: QueueOwner, parentId: string): Promise<void> {
  for (const child of await itemsFor(store, owner)) {
    if (child.dependsOn === parentId && child.status === 'FAILED' && child.lastError === PARENT_FAILED) {
      await store.put({ ...child, status: 'WAITING', lastError: null });
    }
  }
}

/** Puts a FAILED item back in the queue (after the user fixed the cause). Its key is kept. */
export function retryItem(store: QueueStore, item: QueueItem): Promise<void> {
  return exclusive(async () => {
    await store.put({ ...item, status: 'WAITING', lastError: null });
    await requeueChildren(store, item, item.id);
    notifyQueueChange();
  });
}

/**
 * Replaces a saved item's content with what the user corrected. False, and nothing changes, when the item has gone or may already
 * be on the server.
 */
export function editItem(
  store: QueueStore,
  owner: QueueOwner,
  id: string,
  change: { body: Record<string, unknown>; label: string },
): Promise<boolean> {
  return exclusive(async () => {
    const item = (await itemsFor(store, owner)).find((i) => i.id === id);
    if (!item || !canChange(item)) return false;
    await store.put({
      ...item,
      ...change,
      idempotencyKey: newIdempotencyKey(),
      status: 'WAITING',
      attempts: 0,
      maybeSent: false,
      lastError: null,
    });
    await requeueChildren(store, owner, id);
    notifyQueueChange();
    return true;
  });
}

/** Deletes a saved item the user no longer wants, if it cannot already be on the server. */
export function removeItem(store: QueueStore, owner: QueueOwner, id: string): Promise<boolean> {
  return exclusive(async () => {
    const item = (await itemsFor(store, owner)).find((i) => i.id === id);
    if (!item || !canChange(item)) return false;
    await discardItem(store, owner, item);
    return true;
  });
}

/** Drops an item the user gave up on, and any activity waiting on it. */
export async function discardItem(
  store: QueueStore,
  owner: QueueOwner | null,
  item: QueueItem,
): Promise<void> {
  for (const child of (await itemsFor(store, owner)).filter((i) => i.dependsOn === item.id))
    await store.delete(child.id);
  await store.delete(item.id);
  notifyQueueChange();
}
