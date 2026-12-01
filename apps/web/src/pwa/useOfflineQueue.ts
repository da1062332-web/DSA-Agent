// P3-02 the signed-in user's offline queue as React state (owner: Dipanshu). Re-reads on every queue change, tries a sync when it
// mounts, when the browser comes back online, and every 30 seconds while something waits.
import { useCallback, useEffect, useState } from 'react';
import { useOptionalAuth } from '../auth/AuthProvider';
import { itemsFor, onQueueChange, type QueueItem } from './offline-queue';
import { browserSyncDeps, ownerOf, syncNow } from './runtime';
import { discardItem, retryItem } from './sync';

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

export function useOfflineQueue() {
  const session = useOptionalAuth()?.session;
  const owner = ownerOf(session);
  const ownerKey = owner ? `${owner.tenantId}/${owner.userId}` : '';
  const online = useOnline();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [syncing, setSyncing] = useState(false);

  const reload = useCallback(async () => {
    const [tenantId = '', userId = ''] = ownerKey.split('/');
    setItems(ownerKey ? await itemsFor(browserSyncDeps.store, { tenantId, userId }) : []);
  }, [ownerKey]);

  const sync = useCallback(async () => {
    if (!ownerKey) return;
    setSyncing(true);
    try {
      await syncNow();
    } finally {
      setSyncing(false);
      await reload();
    }
  }, [ownerKey, reload]);

  useEffect(() => {
    void reload();
    return onQueueChange(() => void reload());
  }, [reload]);

  const waiting = items.filter((i) => i.status === 'WAITING').length;
  useEffect(() => {
    if (online && ownerKey) void sync();
  }, [online, ownerKey, sync]);
  useEffect(() => {
    if (!waiting || !online) return;
    const t = window.setInterval(() => void sync(), 30_000);
    return () => window.clearInterval(t);
  }, [waiting, online, sync]);

  return {
    owner,
    online,
    syncing,
    items,
    waiting,
    failed: items.filter((i) => i.status === 'FAILED'),
    sync,
    retry: async (item: QueueItem) => {
      await retryItem(browserSyncDeps.store, item);
      await sync();
    },
    discard: (item: QueueItem) => discardItem(browserSyncDeps.store, owner, item),
  };
}
