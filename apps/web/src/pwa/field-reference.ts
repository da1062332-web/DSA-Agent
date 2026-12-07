// P3-02 the lists the offline lead form picks from (owner: Dipanshu). Branch and connector are chosen from server lists, which cannot be
// fetched with no signal, so field mode keeps the last ones it fetched on the phone: active branches (id, code, name) and active
// connectors (id, legal name, the same fields GET /v1/connectors/lookup returns). Organisation set-up only: no customer data. Kept per
// user (a shared phone never shows one user's lists to another) and removed on sign-out (runtime.ts), like the page caches.
import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';

export interface FieldBranch {
  id: string;
  code: string;
  name: string;
}
export interface FieldConnector {
  id: string;
  name: string;
}
export interface FieldReference {
  branches: FieldBranch[];
  connectors: FieldConnector[];
  /** When the lists were last fetched (ISO), or null when nothing is kept yet. */
  savedAt: string | null;
}

export const EMPTY_REFERENCE: FieldReference = { branches: [], connectors: [], savedAt: null };

const PREFIX = 'dsa.field.reference.';
const keyFor = (owner: { tenantId: string; userId: string }) => `${PREFIX}${owner.tenantId}.${owner.userId}`;

/** The lists kept for this user, or the empty lists (also when storage is blocked or holds something unreadable). */
export function loadReference(owner: { tenantId: string; userId: string } | null): FieldReference {
  if (!owner) return EMPTY_REFERENCE;
  try {
    const raw = localStorage.getItem(keyFor(owner));
    if (!raw) return EMPTY_REFERENCE;
    const v = JSON.parse(raw) as Partial<FieldReference>;
    return {
      branches: Array.isArray(v.branches) ? v.branches.filter(isBranch) : [],
      connectors: Array.isArray(v.connectors) ? v.connectors.filter(isConnector) : [],
      savedAt: typeof v.savedAt === 'string' ? v.savedAt : null,
    };
  } catch {
    return EMPTY_REFERENCE;
  }
}

export function saveReference(owner: { tenantId: string; userId: string }, ref: FieldReference): void {
  try {
    localStorage.setItem(keyFor(owner), JSON.stringify(ref));
  } catch {
    // Storage full or blocked: the form still works, with the home branch and no connector.
  }
}

/** Removes every user's kept lists from this browser (sign-out). */
export function clearReferences(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) localStorage.removeItem(k);
    }
  } catch {
    // Storage blocked: nothing was kept.
  }
}

const isBranch = (b: unknown): b is FieldBranch =>
  !!b && typeof (b as FieldBranch).id === 'string' && typeof (b as FieldBranch).name === 'string';
const isConnector = (c: unknown): c is FieldConnector =>
  !!c && typeof (c as FieldConnector).id === 'string' && typeof (c as FieldConnector).name === 'string';

/** Only the fields kept: the API rows carry more than the form needs. */
export function toReference(
  branches: { id: string; code?: string; name: string; status?: string }[],
  connectors: { id: string; legalName?: string; name?: string; status?: string }[],
  now: Date = new Date(),
): FieldReference {
  return {
    branches: branches
      .filter((b) => !b.status || b.status === 'ACTIVE')
      .map((b) => ({ id: b.id, code: b.code ?? '', name: b.name })),
    connectors: connectors
      .filter((c) => !c.status || c.status === 'ACTIVE')
      .map((c) => ({ id: c.id, name: c.legalName ?? c.name ?? c.id })),
    savedAt: now.toISOString(),
  };
}

const listOf = <T>(page: unknown, key: 'data' | 'items'): T[] =>
  Array.isArray(page) ? (page as T[]) : (((page as Record<string, unknown>)?.[key] as T[] | undefined) ?? []);

/**
 * The lists for the form: what is kept, refreshed from the API whenever there is a connection. A list the API refuses (say the
 * connectors module is off, or the user may not read connectors) keeps what was kept before, or stays empty.
 */
export function useFieldReference(
  owner: { tenantId: string; userId: string } | null,
  online: boolean,
): FieldReference {
  const ownerKey = owner ? keyFor(owner) : '';
  const [ref, setRef] = useState<FieldReference>(() => loadReference(owner));
  useEffect(() => {
    setRef(loadReference(owner));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey]);
  useEffect(() => {
    if (!owner || !online) return;
    let cancelled = false;
    void (async () => {
      const kept = loadReference(owner);
      const [b, c] = await Promise.allSettled([
        apiFetch<unknown>('/v1/branches', { query: { status: 'ACTIVE', limit: 200 } }),
        apiFetch<unknown>('/v1/connectors/lookup', { query: { status: 'ACTIVE' } }),
      ]);
      const fresh = toReference(
        b.status === 'fulfilled' ? listOf(b.value, 'data') : [],
        c.status === 'fulfilled' ? listOf(c.value, 'items') : [],
      );
      const next: FieldReference = {
        branches: b.status === 'fulfilled' ? fresh.branches : kept.branches,
        connectors: c.status === 'fulfilled' ? fresh.connectors : kept.connectors,
        savedAt: b.status === 'fulfilled' || c.status === 'fulfilled' ? fresh.savedAt : kept.savedAt,
      };
      if (cancelled) return;
      saveReference(owner, next);
      setRef(next);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey, online]);
  return ref;
}
