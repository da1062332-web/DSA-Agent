// The dots in the sidebar (CMP-NTF.01.1): an item whose page holds an unread notification shows a dot at its right.
// A telecaller creates a lead and the rules route it to a Relationship Manager: the manager's "Leads" item shows the dot.
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnreadNotice } from '../features/notifications/unread-notices';
import { SidebarContent } from './Sidebar';

let unread: UnreadNotice[] = [];
const enabledWith = vi.fn();
vi.mock('../features/notifications/unread-notices', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  useUnreadNotices: (enabled: boolean) => {
    enabledWith(enabled);
    return enabled ? unread : [];
  },
}));

const render = (props: { connectorLogin?: boolean; collapsed?: boolean; at?: string } = {}) =>
  renderToString(
    <MemoryRouter initialEntries={[props.at ?? '/']}>
      <SidebarContent
        isAdmin
        can={() => true}
        connectorLogin={props.connectorLogin}
        collapsed={props.collapsed}
      />
    </MemoryRouter>,
  );
const dots = (html: string) => [...html.matchAll(/data-testid="(shell\.nav-dot\.[^"]+)"/g)].map((m) => m[1]!);

describe('sidebar notification dots', () => {
  beforeEach(() => {
    unread = [];
    enabledWith.mockClear();
  });

  it('TEST-NAVDOT-10 no unread notification, no dot', () => {
    expect(dots(render())).toEqual([]);
  });

  it('TEST-NAVDOT-11 a lead assigned to the person puts a dot on Leads only', () => {
    unread = [{ id: 'ntf_1', deepLink: '/leads/led_1' }];
    expect(dots(render())).toEqual(['shell.nav-dot.leads']);
  });

  it('TEST-NAVDOT-12 each kind of notification dots its own item', () => {
    unread = [
      { id: 'ntf_1', deepLink: '/leads/led_1' },
      { id: 'ntf_2', deepLink: '/tasks' },
      { id: 'ntf_3', deepLink: '/applications/app_1' },
      { id: 'ntf_4', deepLink: '/leads/calling-list' },
    ];
    expect(dots(render()).sort()).toEqual([
      'shell.nav-dot.applications',
      'shell.nav-dot.calling-list',
      'shell.nav-dot.leads',
      'shell.nav-dot.tasks',
    ]);
  });

  it('TEST-NAVDOT-16 payouts and documents waiting for the person dot their own items', () => {
    unread = [
      { id: 'ntf_1', deepLink: '/payouts' },
      { id: 'ntf_2', deepLink: '/documents' },
    ];
    expect(dots(render()).sort()).toEqual(['shell.nav-dot.documents', 'shell.nav-dot.payouts']);
  });

  it('TEST-NAVDOT-17 a notification for a tab of Documents (a verification, a customer upload link) dots the one Documents item', () => {
    unread = [
      { id: 'ntf_1', deepLink: '/verifications/vrf_1' },
      { id: 'ntf_2', deepLink: '/document-sharing' },
    ];
    expect(dots(render())).toEqual(['shell.nav-dot.documents']);
  });

  it('TEST-NAVDOT-18 the menu has one Documents item, and it stays current on each of its tabs', () => {
    const html = render();
    expect(html).toContain('data-testid="shell.nav.documents"');
    for (const gone of ['document-sharing', 'verification', 'verification-workbench'])
      expect(html, gone).not.toContain(`data-testid="shell.nav.${gone}"`);
    const current = (at: string) => {
      const tag = render({ at }).match(/<a[^>]*data-testid="shell\.nav\.documents"[^>]*>/)?.[0] ?? '';
      return /class="[^"]*\bactive\b/.test(tag);
    };
    for (const at of [
      '/documents',
      '/document-sharing',
      '/verifications',
      '/verifications/workbench',
      '/verifications/vrf_1',
    ])
      expect(current(at), at).toBe(true);
    expect(current('/applications')).toBe(false);
  });

  it('TEST-NAVDOT-13 the dot reads as a notification to a screen reader', () => {
    unread = [{ id: 'ntf_1', deepLink: '/tasks' }];
    expect(render()).toMatch(
      /role="img"[^>]*aria-label="New notification"|aria-label="New notification"[^>]*role="img"/,
    );
  });

  it('TEST-NAVDOT-15 on the narrow rail the dot sits on the section that holds the item', () => {
    unread = [{ id: 'ntf_1', deepLink: '/leads/led_1' }];
    expect(dots(render({ collapsed: true }))).toEqual(['shell.nav-dot.category.sales-crm']);
    unread = [];
    expect(dots(render({ collapsed: true }))).toEqual([]);
  });

  it('TEST-NAVDOT-14 a partner portal login does not ask for notifications', () => {
    unread = [{ id: 'ntf_1', deepLink: '/tasks' }];
    expect(dots(render({ connectorLogin: true }))).toEqual([]);
    expect(enabledWith).toHaveBeenCalledWith(false);
  });
});
