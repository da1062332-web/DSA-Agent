// P3-02 can the CRM be reached? (owner: Dipanshu). The browser's own flag (navigator.onLine, the 'online'/'offline' events) only says a
// network adapter is up: with Wi-Fi off, a Windows laptop with a WSL or Hyper-V adapter still reports online, and a phone on a
// connection with no data does too. So the app also checks two servers: sign-in (Supabase Auth, on the internet) and the CRM API.
//   ONLINE       both answer.
//   NO_SIGNAL    the browser says offline, or sign-in does not answer: no usable connection. The shell switches to field mode.
//   SERVER_DOWN  sign-in answers but the API does not: the internet works and the CRM server is down or not started. That is not "no
//                signal", so the shell does not switch; the CRM shows its own error and offers field mode.
// A change away from ONLINE needs two checks in a row that say so; one passed check makes it ONLINE again.
// The checks are ordinary CORS GETs with no credentials or data (sign-in gets the public publishable key, as every sign-in call does).
// Not no-cors: the API's helmet headers (Cross-Origin-Resource-Policy: same-origin) make Chrome refuse an opaque cross-origin answer.
// Any HTTP answer, even an error status, means the server can be reached; only a network failure or the timeout counts as unreachable.
// The timeout is long so a hosted API waking up is not taken for an outage.
import { useSyncExternalStore } from 'react';

/** How often to check while the page is visible, and how long after a first problem to check again before reporting it. */
export const CHECK_EVERY_MS = 10_000;
export const CONFIRM_AFTER_MS = 3_000;
const PROBE_TIMEOUT_MS = 10_000;

export type Connection = 'ONLINE' | 'NO_SIGNAL' | 'SERVER_DOWN';

const browserOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

/** One server check: which server, its URL and the headers it needs. */
export interface ProbeTarget {
  kind: 'API' | 'AUTH';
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
  if (api) targets.push({ kind: 'API', url: `${api}/health` });
  if (auth)
    targets.push({
      kind: 'AUTH',
      url: `${auth}/auth/v1/health`,
      ...(key ? { headers: { apikey: key } } : {}),
    });
  return targets;
}

/** True when the server gives an HTTP answer, whatever its status, within the timeout. */
export async function answers(
  { url, headers }: Pick<ProbeTarget, 'url' | 'headers'>,
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    await fetchFn(url, { mode: 'cors', cache: 'no-store', credentials: 'omit', headers, signal: ctl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

/** Checks every server at once and says what the answers mean (see the top of this file). */
export async function checkServers(
  targets: ProbeTarget[],
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<Connection> {
  const ok = await Promise.all(targets.map((t) => answers(t, fetchFn, timeoutMs)));
  if (ok.every(Boolean)) return 'ONLINE';
  const authAnswered = targets.some((t, i) => t.kind === 'AUTH' && ok[i]);
  return authAnswered ? 'SERVER_DOWN' : 'NO_SIGNAL';
}

export interface WatchDeps {
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  browserOnline: () => boolean;
  probe: () => Promise<Connection>;
  visible: () => boolean;
  onChange: (state: Connection) => void;
  everyMs?: number;
  confirmMs?: number;
}

/**
 * Checks now, then every `everyMs` while visible (every `confirmMs` while a problem waits for confirmation or lasts). Two checks in a
 * row that are not ONLINE report the latest of them; one ONLINE check reports ONLINE. The browser's 'offline' event counts as the first
 * NO_SIGNAL check, and 'online' or the page becoming visible checks at once. Returns the function that stops it.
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
    const state: Connection = d.browserOnline() ? await d.probe() : 'NO_SIGNAL';
    if (stopped || mine !== run) return; // stopped, or a newer check has started
    if (state === 'ONLINE') {
      failures = 0;
      d.onChange('ONLINE');
      schedule(everyMs);
      return;
    }
    failures += 1;
    if (failures >= 2) d.onChange(state);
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
let current: Connection | null = null;
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;
const fromBrowser = (): Connection => (browserOnline() ? 'ONLINE' : 'NO_SIGNAL');

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopWatching && typeof window !== 'undefined') {
    current = fromBrowser();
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
      probe: () => (targets.length ? checkServers(targets) : Promise.resolve<Connection>('ONLINE')),
      visible: () => document.visibilityState !== 'hidden',
      onChange: (state) => {
        if (state === current) return;
        current = state;
        listeners.forEach((l) => l());
      },
    });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && stopWatching) {
      stopWatching();
      stopWatching = null;
      current = null;
    }
  };
}

/** Before the watcher has an answer, the browser flag. */
const snapshot = (): Connection => current ?? fromBrowser();

/** ONLINE, NO_SIGNAL or SERVER_DOWN (see the top of this file). */
export function useConnection(): Connection {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** True while there is no usable connection (NO_SIGNAL): the shell switches to field mode. Not when only the CRM server is down. */
export function useNetworkOffline(): boolean {
  return useConnection() === 'NO_SIGNAL';
}
