// Which sidebar items carry a dot, and which notifications an opened page has seen (CMP-NTF.01.1). Pure functions, no rendering.
import { describe, expect, it } from 'vitest';
import { navRoutesWithNotices, navTargetFor, noticePath, noticesOpenedBy } from './unread-notices';

const NAV = [
  '/',
  '/tasks',
  '/leads',
  '/leads/calling-list',
  '/customers',
  '/applications',
  '/support',
  '/support-desk',
];

describe('noticePath', () => {
  it('TEST-NAVDOT-01 keeps the in-app path and drops query, fragment and a trailing slash', () => {
    expect(noticePath('/leads/led_1')).toBe('/leads/led_1');
    expect(noticePath('/tasks?status=OPEN#top')).toBe('/tasks');
    expect(noticePath('/leads/')).toBe('/leads');
  });

  it('TEST-NAVDOT-02 a link that is not an in-app path has no page', () => {
    expect(noticePath(null)).toBeNull();
    expect(noticePath('')).toBeNull();
    expect(noticePath('https://example.test/leads')).toBeNull();
    expect(noticePath('//example.test/leads')).toBeNull();
  });
});

describe('navTargetFor', () => {
  it('TEST-NAVDOT-03 a page belongs to the item whose route is that page or its parent', () => {
    expect(navTargetFor('/leads/led_1', NAV)).toBe('/leads');
    expect(navTargetFor('/tasks', NAV)).toBe('/tasks');
    expect(navTargetFor('/applications/app_9', NAV)).toBe('/applications');
  });

  it('TEST-NAVDOT-04 the closest item wins, and a similar prefix is not a parent', () => {
    expect(navTargetFor('/leads/calling-list', NAV)).toBe('/leads/calling-list');
    expect(navTargetFor('/support/tkt_1', NAV)).toBe('/support');
    expect(navTargetFor('/support-desk/tkt_1', NAV)).toBe('/support-desk');
    expect(navTargetFor('/leadsheet', NAV)).toBeNull();
  });

  it('TEST-NAVDOT-05 Home owns nothing, and a page with no item gives none', () => {
    expect(navTargetFor('/anything', NAV)).toBeNull();
    expect(navTargetFor('/', NAV)).toBeNull();
  });
});

describe('navRoutesWithNotices', () => {
  it('TEST-NAVDOT-06 each unread notification puts a dot on its item, once however many there are', () => {
    const routes = navRoutesWithNotices(
      [
        { id: 'ntf_1', deepLink: '/leads/led_1' },
        { id: 'ntf_2', deepLink: '/leads/led_2' },
        { id: 'ntf_3', deepLink: '/tasks' },
        { id: 'ntf_4', deepLink: '/leads/calling-list' },
      ],
      NAV,
    );
    expect([...routes].sort()).toEqual(['/leads', '/leads/calling-list', '/tasks']);
  });

  it('TEST-NAVDOT-07 no notifications, or ones the menu has no item for, give no dot', () => {
    expect(navRoutesWithNotices([], NAV).size).toBe(0);
    expect(navRoutesWithNotices([{ id: 'ntf_1', deepLink: '/payouts/pay_1' }], NAV).size).toBe(0);
    expect(navRoutesWithNotices([{ id: 'ntf_2', deepLink: null }], NAV).size).toBe(0);
  });
});

describe('noticesOpenedBy', () => {
  const unread = [
    { id: 'ntf_1', deepLink: '/leads/led_1' },
    { id: 'ntf_2', deepLink: '/leads/led_2' },
    { id: 'ntf_3', deepLink: '/tasks' },
  ];

  it('TEST-NAVDOT-08 opening the page a notification points to reads it, and only that one', () => {
    expect(noticesOpenedBy('/leads/led_1', unread).map((n) => n.id)).toEqual(['ntf_1']);
    expect(noticesOpenedBy('/tasks', unread).map((n) => n.id)).toEqual(['ntf_3']);
  });

  it('TEST-NAVDOT-09 opening the list does not read the notifications about items in it', () => {
    expect(noticesOpenedBy('/leads', unread)).toEqual([]);
    expect(noticesOpenedBy('/customers', unread)).toEqual([]);
  });
});
