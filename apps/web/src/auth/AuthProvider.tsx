// Session state for the app (owner: Dev 1, UI-PLT-001). The Supabase session is the only source of truth;
// nothing is copied to localStorage or sessionStorage by hand. `aal` says whether this session has passed TOTP
// (currentLevel aal2) and whether the user has a verified factor (nextLevel aal2).
import type { AuthenticatorAssuranceLevels, Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getStorageKey, getSupabase, isBypassActive } from './supabase';
import { isUserSwitch, shouldClearCache } from './cache-rule';
import { clearSessionPreferences } from './session-prefs';
import { setAuthToken } from './token';
import { registerSessionExpiredHandler } from '../api/client';

/** Set before an automatic sign-out, so the login page can say why the person is there. */
export const SESSION_EXPIRED_FLAG = 'dsa_session_expired';

// How often to check whether the session has run out. A timer alone can miss expiry while the laptop sleeps.
const EXPIRY_CHECK_MS = 30_000;

export interface Aal {
  current: AuthenticatorAssuranceLevels | null;
  next: AuthenticatorAssuranceLevels | null;
}

interface AuthState {
  /** undefined while the stored session is being read. */
  session: Session | null | undefined;
  /** undefined while loading or signed out. */
  aal: Aal | undefined;
  /** Set after Supabase opens the app from a password-reset link. */
  recovering: boolean;
  refreshAal(): Promise<void>;
  signOut(scope?: 'local' | 'others' | 'global'): Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const lastUserId = useRef<string | null | undefined>(undefined);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [aal, setAal] = useState<Aal | undefined>(undefined);
  const [recovering, setRecovering] = useState(false);

  const refreshAal = useCallback(async () => {
    if (isBypassActive()) {
      setAal({ current: 'aal2', next: 'aal2' });
      return;
    }
    try {
      const { data, error } = await getSupabase().auth.mfa.getAuthenticatorAssuranceLevel();
      // On error the guard treats the session as aal1 with no factor; the API still enforces step-up itself.
      setAal(
        error || !data ? { current: null, next: null } : { current: data.currentLevel, next: data.nextLevel },
      );
    } catch {
      setAal({ current: null, next: null });
    }
  }, []);

  // Remove session copies left by older builds. Nothing reads them now, and a stale copy can show another user's name.
  useEffect(() => {
    for (const k of ['dsa_auth_user', 'dsa_auth_token', 'dsa_token', 'dsa_auth_session']) {
      try {
        localStorage.removeItem(k);
        sessionStorage.removeItem(k);
      } catch {
        // Storage can be blocked; nothing to clean.
      }
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabase();
    // The token is set here, not in an effect: child components mount in the same render as the new session, and
    // their effects run before any parent effect, so they would read the previous user's token.
    const applySession = (next: Session | null) => {
      const previousUser = lastUserId.current;
      const nextUser = next?.user.id ?? null;
      lastUserId.current = nextUser;
      setAuthToken(next?.access_token);
      // A different user (or sign-out, or sign-in after sign-out) must not see cached data from the previous session.
      // The same moments also end the previous sign-in's dashboard choice, so every sign-in starts on the person's own home.
      if (shouldClearCache(previousUser, nextUser)) {
        queryClient.clear();
        clearSessionPreferences();
      }
      if (isUserSwitch(previousUser, nextUser)) {
        window.location.reload();
        return;
      }
      setSession(next);
    };
    void supabase.auth.getSession().then(({ data }) => applySession(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      applySession(next);
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient]);

  useEffect(() => {
    if (session) void refreshAal();
    else setAal(undefined);
  }, [session, refreshAal]);


  const signOut = useCallback(
    async (scope: 'local' | 'others' | 'global' = 'local') => {
      if (scope === 'others') {
        // Only the other sessions end. This device stays signed in, so its stored session is kept (re-test 2 2026-12-03, AUTH-03: it was
        // removed here, which signed this device out at the next reload), and a refusal is raised for the caller to report.
        const { error } = await getSupabase().auth.signOut({ scope });
        if (error) throw error;
        return;
      }
      try {
        localStorage.removeItem('dsa_bypass_active');
        sessionStorage.removeItem('dsa_bypass_active');
        const key = getStorageKey();
        localStorage.removeItem(key);
      } catch {
        // storage unavailable (private mode or blocked); safe to ignore
      }
      try {
        await getSupabase().auth.signOut({ scope });
      } catch {
        // Ignore if Supabase fails to sign out
      }
      setRecovering(false);
      // Start the next session from a clean page. Some screens keep their own copy of the previous user's data
      // outside the query cache, and only a full load is sure to drop all of it.
      setAuthToken(undefined);
      queryClient.clear();
      window.location.replace('/login');
    },
    [queryClient],
  );

  // The current session, readable from callbacks that are registered once.
  const sessionRef = useRef<Session | null | undefined>(undefined);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // Ends the session when the person is no longer signed in: remember why, then sign out and go to the login page.
  const expireSession = useCallback(async () => {
    if (!sessionRef.current) return;
    sessionRef.current = null;
    try {
      sessionStorage.setItem(SESSION_EXPIRED_FLAG, '1');
    } catch {
      // Storage can be blocked; the login page then simply shows no notice.
    }
    await signOut('local');
  }, [signOut]);

  // A 401 from the API while a session is active means the token is no longer accepted.
  useEffect(() => {
    registerSessionExpiredHandler(() => void expireSession());
    return () => registerSessionExpiredHandler(null);
  }, [expireSession]);

  // Sign out once the session's expiry time has passed. Supabase refreshes a live session itself; this covers a session
  // that can no longer be refreshed (for example after a revoked sign-in or a test sign-in with no refresh token).
  useEffect(() => {
    if (!session) return;
    const check = () => {
      const expiresAt = session.expires_at;
      if (expiresAt !== undefined && Date.now() >= expiresAt * 1000) void expireSession();
    };
    check();
    const timer = setInterval(check, EXPIRY_CHECK_MS);
    return () => clearInterval(timer);
  }, [session, expireSession]);

  return (
    <AuthContext.Provider value={{ session, aal, recovering, refreshAal, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

export function useOptionalAuth(): AuthState | null {
  return useContext(AuthContext);
}
