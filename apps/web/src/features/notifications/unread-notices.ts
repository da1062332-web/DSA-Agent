// Unread notifications as the sidebar sees them (CMP-NTF.01.1). Each notification carries a link to the page it is about; the menu item
// whose route holds that page gets a dot while the notification is unread, and the notification is read once its page is opened.
// The bell keeps its own list; both read the same unread query, so a notification read in one place clears the dot at once.
import { useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../api/client';
import { useOptionalAuth } from '../../auth/AuthProvider';

export const UNREAD_NOTICES_KEY = ['notifications', 'unread'] as const;

export interface UnreadNotice {
  id: string;
  deepLink: string | null;
  /** What the notification says ("A lead has been assigned to you"); shown beside the item it is about. */
  title?: string;
}

/** The in-app path of a notification link, without query or fragment. Anything that is not an in-app path gives null. */
export function noticePath(deepLink: string | null | undefined): string | null {
  if (!deepLink || !deepLink.startsWith('/') || deepLink.startsWith('//')) return null;
  const path = (deepLink.split(/[?#]/)[0] ?? '').replace(/\/+$/, '');
  return path === '' ? '/' : path;
}

/**
 * The record a notification is about, when its link is a record under `base` ('/leads/lead_01' under '/leads' gives 'lead_01').
 * A page under the base that is not a record ('/leads/calling-list', '/leads/new') is not named here: pass it in `notRecords`.
 */
export function noticeRecordId(
  deepLink: string | null | undefined,
  base: string,
  notRecords: readonly string[] = [],
): string | null {
  const path = noticePath(deepLink);
  if (!path || !path.startsWith(`${base}/`)) return null;
  const rest = path.slice(base.length + 1);
  return rest === '' || rest.includes('/') || notRecords.includes(rest) ? null : rest;
}

/** The menu route a notification belongs to: the longest route that is the notification's page or a parent of it. Home owns nothing. */
export function navTargetFor(path: string, navPaths: readonly string[]): string | null {
  let best: string | null = null;
  for (const to of navPaths) {
    if (to === '/') continue;
    if (path !== to && !path.startsWith(`${to}/`)) continue;
    if (best === null || to.length > best.length) best = to;
  }
  return best;
}

/** The menu routes that carry a dot: those that hold the page of at least one unread notification. */
export function navRoutesWithNotices(
  notices: readonly UnreadNotice[],
  navPaths: readonly string[],
): ReadonlySet<string> {
  const routes = new Set<string>();
  for (const notice of notices) {
    const path = noticePath(notice.deepLink);
    const target = path ? navTargetFor(path, navPaths) : null;
    if (target) routes.add(target);
  }
  return routes;
}

/** The unread notifications whose own page is the one now open (so they have been seen). */
export function noticesOpenedBy(pathname: string, notices: readonly UnreadNotice[]): UnreadNotice[] {
  const here = noticePath(pathname);
  return here ? notices.filter((n) => noticePath(n.deepLink) === here) : [];
}

const NONE: UnreadNotice[] = [];

/** The signed-in person's unread notifications (newest 100). Empty while loading or if the list cannot be read: no dot is wrong less often than a false one. */
export function useUnreadNotices(enabled = true): UnreadNotice[] {
  const session = useOptionalAuth()?.session;
  const query = useQuery({
    queryKey: [...UNREAD_NOTICES_KEY, session?.user.id],
    queryFn: async () => {
      const body = await apiFetch<{ data?: UnreadNotice[] }>('/v1/notifications', {
        query: { status: 'UNREAD', limit: 100 },
      });
      return (body.data ?? []).map((n) => ({ id: n.id, deepLink: n.deepLink ?? null, title: n.title }));
    },
    enabled: enabled && !!session,
    retry: false,
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  return query.data ?? NONE;
}

/**
 * The unread notifications about the records under `base`, by record id: the lists use it to mark the lead or application a dot in the
 * sidebar is about. A record with more than one unread notification keeps the newest first.
 */
export function useUnreadNoticesByRecord(
  base: string,
  notRecords: readonly string[] = [],
): ReadonlyMap<string, UnreadNotice> {
  const notices = useUnreadNotices();
  return useMemo(() => {
    const byRecord = new Map<string, UnreadNotice>();
    for (const notice of notices) {
      const id = noticeRecordId(notice.deepLink, base, notRecords);
      if (id && !byRecord.has(id)) byRecord.set(id, notice);
    }
    return byRecord;
    // notRecords is a constant list at each call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notices, base]);
}

/** Marks a notification read when its page is opened. Runs once in the app layout. */
export function useMarkOpenedNoticesRead(pathname: string, enabled = true): void {
  const notices = useUnreadNotices(enabled);
  const queryClient = useQueryClient();
  const sent = useRef(new Set<string>());
  useEffect(() => {
    const ids = noticesOpenedBy(pathname, notices)
      .map((n) => n.id)
      .filter((id) => !sent.current.has(id));
    if (ids.length === 0) return;
    ids.forEach((id) => sent.current.add(id));
    apiFetch('/v1/notifications/read', { method: 'POST', body: { notificationIds: ids } })
      .then(() => queryClient.invalidateQueries({ queryKey: UNREAD_NOTICES_KEY }))
      .catch(() => ids.forEach((id) => sent.current.delete(id)));
  }, [pathname, notices, queryClient]);
}
