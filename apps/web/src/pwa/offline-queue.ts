// P3-02 offline queue (owner: Dipanshu). What a field user saves with no signal: a new lead or a logged activity, kept on the
// device in IndexedDB until it reaches the API. Each item carries the Idempotency-Key it was created with, and every attempt sends
// that same key, so a retry after a lost response never creates a second record (the API replays the first answer).
// Items belong to the user and tenant that saved them: only that user's session lists or sends them, and signing out leaves them
// on the device for that user (owner decision, 30 Nov 2026). They hold the user's own drafts and nothing fetched from the API.

export type QueueKind = 'LEAD' | 'ACTIVITY';
export type QueueStatus = 'WAITING' | 'FAILED';

export interface QueueOwner {
  userId: string;
  tenantId: string;
}

export interface QueueItem extends QueueOwner {
  id: string;
  kind: QueueKind;
  /** The API path the body is POSTed to. */
  path: string;
  body: Record<string, unknown>;
  idempotencyKey: string;
  /** What the sync list shows, e.g. "Lead: Sunita". */
  label: string;
  createdAt: string;
  status: QueueStatus;
  attempts: number;
  lastError: string | null;
  /** An activity about a lead that is itself still queued: the lead item's id until that lead is created. */
  dependsOn?: string | null;
  /**
   * True once a send may have reached the server without an answer, so the record may already exist. Items queued before this was
   * kept have none; one that has been attempted counts as possibly sent.
   */
  maybeSent?: boolean;
}

/** Whether the user may edit or delete a saved item: one the server refused, or one that has never left the phone. */
export const canChange = (item: QueueItem): boolean =>
  item.status === 'FAILED' || !(item.maybeSent ?? item.attempts > 0);

export const newIdempotencyKey = (): string => crypto.randomUUID();

export interface QueueStore {
  all(): Promise<QueueItem[]>;
  put(item: QueueItem): Promise<void>;
  delete(id: string): Promise<void>;
}

/** In memory: tests, and browsers without IndexedDB (the queue then lasts as long as the tab). */
export function memoryStore(seed: QueueItem[] = []): QueueStore {
  const items = new Map(seed.map((i) => [i.id, structuredClone(i)]));
  return {
    all: async () => [...items.values()].map((i) => structuredClone(i)),
    put: async (item) => void items.set(item.id, structuredClone(item)),
    delete: async (id) => void items.delete(id),
  };
}

const DB_NAME = 'dsa-offline';
const STORE = 'outbox';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = op(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      }),
  );
}

export function indexedDbStore(): QueueStore {
  return {
    all: () => run('readonly', (s) => s.getAll() as IDBRequest<QueueItem[]>),
    put: (item) => run('readwrite', (s) => s.put(item)).then(() => undefined),
    delete: (id) => run('readwrite', (s) => s.delete(id)).then(() => undefined),
  };
}

let defaultStore: QueueStore | null = null;
/** The browser's store: IndexedDB when available. */
export function browserStore(): QueueStore {
  if (!defaultStore) defaultStore = typeof indexedDB !== 'undefined' ? indexedDbStore() : memoryStore();
  return defaultStore;
}

const listeners = new Set<() => void>();
/** Called after any change to the queue, so the sync bar can refresh. Returns the unsubscribe. */
export function onQueueChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export function notifyQueueChange(): void {
  for (const fn of listeners) fn();
}

const newKey = () => crypto.randomUUID();

export async function enqueue(
  store: QueueStore,
  owner: QueueOwner,
  entry: {
    kind: QueueKind;
    path: string;
    body: Record<string, unknown>;
    label: string;
    dependsOn?: string | null;
  },
  now: Date = new Date(),
): Promise<QueueItem> {
  const item: QueueItem = {
    ...owner,
    ...entry,
    dependsOn: entry.dependsOn ?? null,
    id: `q_${newKey()}`,
    idempotencyKey: newIdempotencyKey(),
    createdAt: now.toISOString(),
    status: 'WAITING',
    attempts: 0,
    lastError: null,
    maybeSent: false,
  };
  await store.put(item);
  notifyQueueChange();
  return item;
}

/** The signed-in user's items, oldest first. Another user's items on the same device are never returned. */
export async function itemsFor(store: QueueStore, owner: QueueOwner | null): Promise<QueueItem[]> {
  if (!owner) return [];
  return (await store.all())
    .filter((i) => i.userId === owner.userId && i.tenantId === owner.tenantId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
