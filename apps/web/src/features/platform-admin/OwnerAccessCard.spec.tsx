// The super admin's "Resend owner invitation" on the tenant page: the card offers the action and says when it stops working.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OwnerAccessCard } from './OwnerAccessCard';

describe('Owner access card', () => {
  it('TEST-TEN-OWNER-WEB-01 offers Give temporary password and Resend invitation e-mail, mentions the authenticator code, and shows no result before it is used', () => {
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <OwnerAccessCard tenantId="ten_demo" />
      </QueryClientProvider>,
    );
    expect(html).toContain('platform.tenant.ownerAccess.resend');
    expect(html).toContain('Give temporary password');
    expect(html).toContain('Resend invitation e-mail');
    expect(html).toContain('platform.tenant.ownerAccess.tempPassword');
    expect(html).toMatch(/authenticator code/);
    expect(html).not.toContain('platform.tenant.ownerAccess.sent');
    expect(html).not.toContain('auth.tempPassword.notice');
  });
});
