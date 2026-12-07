import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoginPage } from './LoginPage';
import { testOtp } from './test-auth';

vi.mock('./AuthProvider', () => ({
  useAuth: () => ({
    session: null,
    aal: undefined,
    recovering: false,
    refreshAal: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock('./supabase', () => ({
  getSupabase: () => ({
    auth: {
      signInWithPassword: vi.fn(),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  saveBypassSession: vi.fn(),
  getStorageKey: () => 'sb-test-auth-token',
}));

describe('LoginPage Component — Clean Sign In UI', () => {
  it('the fixed test code is 000000 by default', () => {
    expect(testOtp()).toBe('000000');
  });

  it('renders clean standard sign in screen with email, password, and submit', () => {
    const queryClient = new QueryClient();
    const html = renderToString(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(html).toContain('Sign in');
    expect(html).toContain('Use your work email and password');
    expect(html).toContain('DSA CRM');
    expect(html).toContain('Forgot password? Reset it by email');
    expect(html).toContain('data-testid="auth.email"');
    expect(html).toContain('data-testid="auth.password"');
    expect(html).toContain('data-testid="auth.submit"');
    expect(html).toContain('data-testid="auth.forgot"');
    // Unwanted elements (tabs, dropdowns) are not present
    expect(html).not.toContain('Test OTP Bypass');
    expect(html).not.toContain('Quick Select User');
  });

  it('TEST-AUTH-LOGIN-ANIM-001 every animation on the sign-in screen is switched off for reduced motion', () => {
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // Every class that runs a CSS animation (entrance, drifting background, brand slide) has a reduced-motion rule that sets it to none.
    const animated = new Set(
      [...html.matchAll(/\.(css-[\w-]+)\{[^}]*?animation:(?!none)[^}]*\}/g)].map((m) => m[1]),
    );
    expect(animated.size).toBeGreaterThan(0);
    for (const cls of animated) {
      expect(html, cls).toMatch(
        new RegExp(`prefers-reduced-motion: reduce\\)\\{\\.${cls}\\{[^}]*animation:none`),
      );
    }
  });
});
