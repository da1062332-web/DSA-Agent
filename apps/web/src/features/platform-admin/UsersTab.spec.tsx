// apps/web/src/features/platform-admin/UsersTab.spec.tsx — M-184: the Users tab of the Platform Console lists active users across tenants
// read-only, shows only the masked email the API returned, says an empty answer is empty and a failed read is a failed read.
// The web workspace tests screens with react-dom/server, so each case renders the tab with the data the page would hand it.
import type { PlatformActiveUser, PlatformTenantSummary } from '@dsa/contracts';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PlatformUsersPage } from './api';
import { NO_USERS_TEXT, rangeText, USERS_READ_FAILED_TEXT, UsersTab, type UsersTabProps } from './UsersTab';

const user = (over: Partial<PlatformActiveUser> = {}): PlatformActiveUser => ({
  id: 'usr_demo_1',
  tenantId: 'ten_demo_01',
  tenantSlug: 'demo',
  tenantName: 'Demo DSA Pvt Ltd',
  tenantType: 'DSA_ORG',
  displayName: 'Asha Rao',
  emailMasked: 'a***@demo.example.com',
  userType: 'STAFF',
  roles: ['ROLE-RM', 'ROLE-TEAM-MGR'],
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

const page = (data: PlatformActiveUser[], total = data.length): PlatformUsersPage => ({
  data,
  meta: { total, limit: 50, offset: 0 },
});

const noop = () => undefined;

function render(props: Partial<UsersTabProps> = {}): string {
  return renderToString(
    <UsersTab
      page={undefined}
      loading={false}
      failed={false}
      tenants={[{ id: 'ten_demo_01', legalName: 'Demo DSA Pvt Ltd' } as PlatformTenantSummary]}
      tenantId=""
      search=""
      offset={0}
      onTenantChange={noop}
      onSearch={noop}
      onOffsetChange={noop}
      {...props}
    />,
  );
}

describe('M-184 Platform Console: the Users tab', () => {
  it('TEST-ADM-USERS-WEB-01 rows show the tenant, name, masked email, type and roles without the ROLE- prefix; nothing offers to change a user', () => {
    const html = render({ page: page([user()], 120) });

    expect(html).toContain('Demo DSA Pvt Ltd');
    expect(html).toContain('Asha Rao');
    expect(html).toContain('a***@demo.example.com');
    expect(html).toContain('RM');
    expect(html).toContain('TEAM-MGR');
    expect(html).toContain('Showing 1 to 1 of 120');
    expect(html).not.toMatch(/deactivate|suspend|edit user|reset password/i);
  });

  it('TEST-ADM-USERS-WEB-05 without a tenants list (a tenant page) there is no tenant picker and no tenant column', () => {
    const html = render({ page: page([user()]), tenants: undefined });
    expect(html).toContain('Active users');
    expect(html).not.toContain('Active users across tenants');
    expect(html).not.toContain('All tenants');
    expect(html).not.toContain('>Tenant<');
    expect(html).toContain('Asha Rao');
  });

  it('TEST-ADM-USERS-WEB-02 an empty answer says so; a failed read says that, and shows no table', () => {
    expect(render({ page: page([]) })).toContain(NO_USERS_TEXT);

    const failed = render({ failed: true });
    expect(failed).toContain(USERS_READ_FAILED_TEXT);
    expect(failed).not.toContain('platform.users.table');
  });

  it('TEST-ADM-USERS-WEB-03 Previous is disabled on the first page and Next on the last', () => {
    const first = render({ page: page([user()], 1), offset: 0 });
    expect(first).toMatch(
      /disabled=""[^>]*data-testid="platform.users.prev"|data-testid="platform.users.prev"[^>]*disabled/,
    );
    expect(first).toMatch(
      /disabled=""[^>]*data-testid="platform.users.next"|data-testid="platform.users.next"[^>]*disabled/,
    );

    const middle = render({ page: page([user()], 500), offset: 50 });
    expect(middle).not.toMatch(
      /data-testid="platform.users.next"[^>]*disabled|disabled=""[^>]*data-testid="platform.users.next"/,
    );
  });

  it('TEST-ADM-USERS-WEB-04 rangeText counts from one and handles an empty page', () => {
    expect(rangeText(0, 50, 212)).toBe('Showing 1 to 50 of 212');
    expect(rangeText(50, 50, 212)).toBe('Showing 51 to 100 of 212');
    expect(rangeText(0, 0, 0)).toBe(NO_USERS_TEXT);
  });
});
