// P3-02 offline sync (owner: Dipanshu). Sends the signed-in user's waiting items, oldest first, each with the Idempotency-Key it was
// queued with. One sync runs at a time: a second call while one is running waits for it instead of sending the same items again.
//   success                     → the item is removed (an activity waiting on it gets the new lead's id)
//   no network (status 0)       → stop; everything stays WAITING for the next try
//   401, 429 or 5xx             → stop; the item stays WAITING (session refresh, rate limit or outage)
//   409 IDEMPOTENCY_IN_PROGRESS → stop; the first attempt is still being processed
//   any other 4xx               → the item is FAILED with the API's message, shown in the sync list to fix or discard
import { ApiError, errorText } from '../api/client';
import { itemsFor, notifyQueueChange, type QueueItem, type QueueOwner, type QueueStore } from './offline-queue';

export interface SyncDeps {
  store: QueueStore;
  owner: () => QueueOwner | null;
  /** POSTs the body with the given Idempotency-Key and returns the response body. */
  send: (path: string, body: Record<string, unknown>, idempotencyKey: string) => Promise<unknown>;
  /** Fills what the form could not know offline (the lead's branch). May throw an ApiError like send. */
  prepare?: (item: QueueItem) => Promise<QueueItem>;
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

let running: Promise<SyncResult> | null = null;

export function syncQueue(deps: SyncDeps): Promise<SyncResult> {
  if (!running) running = drain(deps).finally(() => (running = null));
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
        await deps.store.put({ ...child, status: 'FAILED', lastError: 'The lead this activity belongs to could not be saved.' });
        failed++;
        notifyQueueChange();
      }
    }
    const current = items.find((i) => i.status === 'WAITING' && !i.dependsOn && !tried.has(i.id));
    if (!current) break;
    tried.add(current.id);
    let item = { ...current, attempts: current.attempts + 1 };
    try {
      if (deps.prepare) item = await deps.prepare(item);
      await deps.store.put(item); // the prepared body is kept, so every retry sends exactly the same request
      const res = await deps.send(item.path, item.body, item.idempotencyKey);
      await deps.store.delete(item.id);
      sent++;
      const id = createdId(res);
      if (item.kind === 'LEAD' && id) {
        for (const child of (await itemsFor(deps.store, owner)).filter((i) => i.dependsOn === item.id)) {
          await deps.store.put({ ...child, dependsOn: null, body: { ...child.body, subjectType: 'LEAD', subjectId: id } });
        }
      }
      notifyQueueChange();
    } catch (err) {
      if (isTransient(err)) {
        await deps.store.put({ ...item, lastError: err instanceof Error ? errorText(err) : null });
        notifyQueueChange();
        break;
      }
      await deps.store.put({ ...item, status: 'FAILED', lastError: errorText(err) });
      failed++;
      notifyQueueChange();
    }
  }
  const left = await itemsFor(deps.store, owner);
  return { sent, failed, waiting: left.filter((i) => i.status === 'WAITING').length };
}

/** Puts a FAILED item back in the queue (after the user fixed the cause). Its key is kept. */
export async function retryItem(store: QueueStore, item: QueueItem): Promise<void> {
  await store.put({ ...item, status: 'WAITING', lastError: null });
  notifyQueueChange();
}

/** Drops an item the user gave up on, and any activity waiting on it. */
export async function discardItem(store: QueueStore, owner: QueueOwner | null, item: QueueItem): Promise<void> {
  for (const child of (await itemsFor(store, owner)).filter((i) => i.dependsOn === item.id)) await store.delete(child.id);
  await store.delete(item.id);
  notifyQueueChange();
}
