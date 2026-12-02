// Per-session screen preferences (owner: Dev 1). A person who holds several roles can pick which dashboard they are looking at; that
// choice belongs to one sign-in, not to the browser. It is cleared when a sign-in starts or ends, so every sign-in begins on the
// person's own home (their highest-priority role's dashboard) and never inherits the previous person's view.

/** localStorage key of the dashboard role picked in the role switcher (see features/dashboard/RoleDashboardRouter.tsx). */
export const ACTIVE_ROLE_KEY = 'qloax_active_dashboard_role';

/** Where every sign-in lands. `/` shows the dashboard of the signed-in person's own role. */
export const HOME_PATH = '/';

export function clearSessionPreferences(): void {
  try {
    localStorage.removeItem(ACTIVE_ROLE_KEY);
  } catch {
    // Storage can be blocked; the preference is then simply not remembered either.
  }
}

const ACTIVE_ROLE_EVENT = 'qloax:active-dashboard-role';

/** The dashboard role picked in the switcher, or null. */
export function readActiveRole(): string | null {
  try {
    return localStorage.getItem(ACTIVE_ROLE_KEY);
  } catch {
    return null;
  }
}

/** Remembers the picked dashboard role and tells the header, which shows it (manual test report 2026-12-02, DASH-02 / DEF-13). */
export function writeActiveRole(role: string): void {
  try {
    localStorage.setItem(ACTIVE_ROLE_KEY, role);
  } catch {
    // Storage can be blocked; the choice then lasts for this page only.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ACTIVE_ROLE_EVENT));
}

/** Calls back when the picked dashboard role changes in this tab or another one. Returns the unsubscribe function. */
export function subscribeActiveRole(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (e.key === ACTIVE_ROLE_KEY) onChange();
  };
  window.addEventListener(ACTIVE_ROLE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(ACTIVE_ROLE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}
