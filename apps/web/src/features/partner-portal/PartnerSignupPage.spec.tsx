// F-09 the public partner sign-up renders without a session, and shows no form until the link has been checked.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PartnerSignupPage } from './PartnerSignupPage';

vi.mock('./api', () => ({
  getInviteInfo: vi.fn().mockResolvedValue({}),
  submitPartnerSignup: vi.fn(),
}));

describe('TEST-PSU-WEB-20 public partner sign-up page', () => {
  it('shows a placeholder while the link is checked, and no form fields or bank inputs yet', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const html = renderToString(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/partner-signup/abcdefghijklmnopqrstuvwx']}>
          <Routes>
            <Route path="/partner-signup/:token" element={<PartnerSignupPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(html).toContain('data-testid="partner-signup.page"');
    expect(html).not.toContain('partner-signup.accountNumber');
    expect(html).not.toContain('partner-signup.submit');
  });
});
