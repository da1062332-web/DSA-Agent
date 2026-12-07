// Small API mocking helpers for the P1-04, P2-04, P2-05 and P4-04 journeys (owner: Dipanshu). Synthetic data only.
import type { Page, Route } from '@playwright/test';

export const json = (route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'access-control-expose-headers': 'ETag, Content-Disposition', ...headers },
    body: JSON.stringify(body),
  });

export const list = (data: unknown[]) => ({ data, meta: { nextCursor: null, limit: 50 } });

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

type Handler = (route: Route, sent: Sent) => unknown;

/**
 * Answers GETs and writes under /v1 from a table keyed "METHOD /v1/path" (the query string is ignored), and records every write.
 * Anything not in the table falls through to the persona session's safety net (an empty list, or 404).
 */
export async function mockApi(page: Page, table: Record<string, Handler>): Promise<Sent[]> {
  const writes: Sent[] = [];
  await page.route(
    (url) => url.pathname.startsWith('/v1/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const handler = table[`${req.method()} ${path}`];
      if (!handler) return route.fallback();
      const sent: Sent = {
        method: req.method(),
        path,
        body: req.postData() ? JSON.parse(req.postData()!) : {},
        headers: req.headers(),
      };
      if (req.method() !== 'GET') writes.push(sent);
      await handler(route, sent);
    },
  );
  return writes;
}
