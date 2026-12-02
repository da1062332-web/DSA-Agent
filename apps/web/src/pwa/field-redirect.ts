// P3-02 field mode opens by itself with no signal (owner: Dipanshu). Used by the app shell (AppLayout): a page opened with no signal
// goes straight to /field, and a page in use goes there once the CRM has been unreachable for a few seconds, so a short drop does not
// throw away what is being typed. /field gets the page the user was on, to offer the way back when the signal returns.
import { useNetworkOffline } from './connectivity';

/**
 * True while the CRM cannot be reached: at once when the page opens with no connection, otherwise once a failed check is confirmed
 * a few seconds later (connectivity.ts), so a short drop does not switch. Back to false as soon as a check passes.
 */
export function useOfflineFor(): boolean {
  return useNetworkOffline();
}

/** The navigation state the shell hands to /field. */
export type FieldState = { from?: string };

/**
 * The in-app page to go back to from field mode: the page the shell came from when it is a plain path of this app, else Home. Anything
 * else (another origin, `//host`, a public page, /field itself) gives Home.
 */
export function fieldReturnPath(state: unknown): string {
  const from = (state as FieldState | null)?.from;
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//') || from.includes('\\'))
    return '/';
  const path = from.split(/[?#]/)[0]!;
  if (path === '/field' || path === '/login') return '/';
  return from;
}
