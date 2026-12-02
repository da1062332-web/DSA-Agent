// P3-02 is the CRM reachable? (owner: Dipanshu). The browser's own flag (navigator.onLine, the 'online'/'offline' events) only says a
// network adapter is up: with Wi-Fi off, a Windows laptop with a WSL or Hyper-V adapter still reports online, and a phone on a
// connection with no data does too. So the app also checks the servers it needs: the API (/health) and sign-in (Supabase Auth).
// Offline means the browser says so, or a server failed to answer twice in a row; online again as soon as a check passes.
// The checks are ordinary CORS GETs with no credentials or data (sign-in gets the public publishable key, as every sign-in call does).
// Not no-cors: the API's helmet headers (Cross-Origin-Resource-Policy: same-origin) make Chrome refuse an opaque cross-origin answer,
// which looked like no signal. Any HTTP answer, even an error status, means the server can be reached; only a network failure or the
// timeout counts as unreachable. The timeout is long so a hosted API waking up is not taken for no signal.
import { useSyncExternalStore } from 'react';

/** How often to check while the page is visible, and how long after a first failure to check again before saying offline. */
export const CHECK_EVERY_MS = 10_000;
export const CONFIRM_AFTER_MS = 3_000;
const PROBE_TIMEOUT_MS = 10_000;

const browserOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

/** One server check: a URL and the headers it needs. */
export interface ProbeTarget {
  url: string;
  headers?: Record<string, string>;
}

/** The servers the app needs, from the web build's settings. Empty in tests and server renders: then only the browser flag counts. */
export function probeTargets(env: Record<string, unknown> = import.meta.env ?? {}): ProbeTarget[] {
  const str = (k: string) => (typeof env[k] === 'string' ? (env[k] as string).trim() : '');
  const api = str('VITE_API_BASE_URL').replace(/\/+$/, '');
  const auth = str('VITE_SUPABASE_URL').replace(/\/+$/, '');
  const key = str('VITE_SUPABASE_PUBLISHABLE_KEY');
  const targets: ProbeTarget[] = [];
  if (api) targets.push({ url: `${api}/health` });
  if (auth) targets.push({ url: `${auth}/auth/v1/health`, ...(key ? { headers: { apikey: key } } : {}) });
  return targets;
}

/** True when every server gives an HTTP answer, whatever its status, within the timeout. */
export async function reachable(
  targets: ProbeTarget[],
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const one = async ({ url, headers }: ProbeTarget) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      await fetchFn(url, {
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
        headers,
        signal: ctl.signal,
      });
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  };
  return (await Promise.all(targets.map(one))).every(Boolean);
}

export interface WatchDeps {
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  browserOnline: () => boolean;
  probe: () => Promise<boolean>;
  visible: () => boolean;
  onChange: (offline: boolean) => void;
  everyMs?: number;
  confirmMs?: number;
}

/**
 * Checks now, then every `everyMs` while visible (every `confirmMs` while a failure waits for confirmation or the app is offline). Two
 * failed checks in a row make it offline; one passed check makes it online. The browser's 'offline' event counts as the first failure
 * and 'online' or the page becoming visible checks at once. Returns the function that stops it.
 */
export function watchConnectivity(d: WatchDeps): () => void {
  const everyMs = d.everyMs ?? CHECK_EVERY_MS;
  const confirmMs = d.confirmMs ?? CONFIRM_AFTER_MS;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let run = 0;
  let stopped = false;

  const schedule = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void check(), ms);
  };
  const check = async () => {
    const mine = ++run;
    const ok = d.browserOnline() && (await d.probe());
    if (stopped || mine !== run) return; // stopped, or a newer check has started
    if (ok) {
      failures = 0;
      d.onChange(false);
      schedule(everyMs);
      return;
    }
    failures += 1;
    if (failures >= 2) d.onChange(true);
    schedule(confirmMs);
  };
  const onOffline = () => {
    failures = Math.max(failures, 1);
    schedule(confirmMs);
  };
  const onOnline = () => void check();
  const onVisible = () => {
    if (d.visible()) void check();
    else clearTimeout(timer);
  };

  d.target.addEventListener('offline', onOffline);
  d.target.addEventListener('online', onOnline);
  d.target.addEventListener('visibilitychange', onVisible);
  void check();
  return () => {
    stopped = true;
    clearTimeout(timer);
    d.target.removeEventListener('offline', onOffline);
    d.target.removeEventListener('online', onOnline);
    d.target.removeEventListener('visibilitychange', onVisible);
  };
}

// One watcher for the whole app, started by the first component that asks and stopped when none is left.
let offlineNow: boolean | null = null;
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopWatching && typeof window !== 'undefined') {
    offlineNow = !browserOnline();
    const targets = probeTargets();
    stopWatching = watchConnectivity({
      // 'visibilitychange' fires on the document, 'online' and 'offline' on the window.
      target: {
        addEventListener: (t, l) =>
          l && (t === 'visibilitychange' ? document : window).addEventListener(t, l),
        removeEventListener: (t, l) =>
          l && (t === 'visibilitychange' ? document : window).removeEventListener(t, l),
      },
      browserOnline,
      probe: () => (targets.length ? reachable(targets) : Promise.resolve(true)),
      visible: () => document.visibilityState !== 'hidden',
      onChange: (offline) => {
        if (offline === offlineNow) return;
        offlineNow = offline;
        listeners.forEach((l) => l());
      },
    });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && stopWatching) {
      stopWatching();
      stopWatching = null;
      offlineNow = null;
    }
  };
}

/** Before the watcher has an answer, the browser flag. */
const snapshot = () => offlineNow ?? !browserOnline();

/** True while the CRM cannot be reached (see the top of this file). */
export function useNetworkOffline(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
