// P3-02 service worker (owner: Dipanshu). Loads service-worker.js as the build emits it, in a sandbox with a fake `self`, Cache
// Storage and network, then fires install, fetch, message, push and notificationclick events at it. Checks: API responses are never
// cached; the app opens offline from the cached shell; static files are cache first; logout clears every cache; a push shows only
// its title and body and never opens another site.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { renderServiceWorker } from './vite-plugin';

const TEMPLATE = readFileSync(path.join(__dirname, 'service-worker.js'), 'utf8');
const ORIGIN = 'https://crm.example.test';

class FakeCache {
  entries = new Map<string, Response>();
  async put(req: Request | string, res: Response) {
    this.entries.set(typeof req === 'string' ? new URL(req, ORIGIN).href : req.url, res);
  }
  async match(req: Request | string) {
    return this.entries.get(typeof req === 'string' ? new URL(req, ORIGIN).href : req.url)?.clone();
  }
  async keys() {
    return [...this.entries.keys()].map((u) => new Request(u));
  }
  async delete(req: Request | string) {
    return this.entries.delete(typeof req === 'string' ? new URL(req, ORIGIN).href : req.url);
  }
}

function load(precache: string[] = ['/assets/index-abc.js']) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const stores = new Map<string, FakeCache>();
  const network = { online: true, requests: [] as string[] };
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const matchOptions: unknown[] = [];
  const caches = {
    open: async (name: string) => stores.get(name) ?? (stores.set(name, new FakeCache()), stores.get(name)!),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (req: Request | string, options?: unknown) => {
      matchOptions.push(options);
      for (const c of stores.values()) {
        const hit = await c.match(req);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const fetchFn = async (req: Request | string) => {
    const url = new URL(typeof req === 'string' ? req : req.url, ORIGIN).href;
    network.requests.push(url);
    if (!network.online) throw new TypeError('Failed to fetch');
    const res = new Response(`body of ${url}`, { status: 200 });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  let exposed: {
    routeOf: (r: unknown, o: string) => string;
    safeLink: (l: unknown) => string;
    SHELL: string;
  } | null = null;
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
    skipWaiting: async () => undefined,
    clients: {
      claim: async () => undefined,
      matchAll: async () => [],
      openWindow: async (u: string) => opened.push(u),
    },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) =>
        shown.push({ title, options }),
    },
    __PWA_TEST__: { expose: (x: typeof exposed) => (exposed = x) },
  };
  vm.runInNewContext(renderServiceWorker(TEMPLATE, precache), {
    self,
    caches,
    fetch: fetchFn,
    URL,
    Response,
    Request,
    Promise,
    console,
  });
  /** Fires an event; resolves with what respondWith got (or undefined when the worker left the request alone). */
  const fire = async (type: string, init: Record<string, unknown> = {}) => {
    let responded: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    handlers[type]!({
      ...init,
      respondWith: (p: Promise<Response>) => (responded = p),
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
    return responded ? await responded : undefined;
  };
  const request = (p: string, init: { method?: string; mode?: string } = {}) => {
    const r = new Request(new URL(p, ORIGIN), { method: init.method ?? 'GET' });
    if (init.mode) Object.defineProperty(r, 'mode', { value: init.mode });
    return r;
  };
  return { fire, request, stores, network, shown, opened, matchOptions, api: () => exposed! };
}

describe('P3-02 service worker', () => {
  it('TEST-PWA-SW-001 install caches the shell: index.html, the manifest, the icons and the build files', async () => {
    const sw = load(['/assets/index-abc.js', '/assets/vendor-def.js']);
    await sw.fire('install');
    const [name, cache] = [...sw.stores.entries()][0]!;
    expect(name).toMatch(/^dsa-shell-[0-9a-f]{12}$/);
    const urls = (await cache.keys()).map((r) => new URL(r.url).pathname).sort();
    expect(urls).toEqual(
      [
        '/assets/index-abc.js',
        '/assets/vendor-def.js',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/index.html',
        '/manifest.webmanifest',
      ].sort(),
    );
  });

  it('TEST-PWA-SW-002 API, auth and portal requests are never answered from or put in a cache', async () => {
    const sw = load();
    await sw.fire('install');
    for (const p of [
      '/v1/me',
      '/v1/leads?limit=20',
      '/auth/v1/token',
      '/public/v1/auth/config',
      '/portal/v1/referrals',
    ]) {
      expect(sw.api().routeOf(sw.request(p), ORIGIN), p).toBe('network');
      expect(await sw.fire('fetch', { request: sw.request(p) }), p).toBeUndefined();
    }
    expect(sw.api().routeOf(sw.request('/v1/leads', { method: 'POST' }), ORIGIN)).toBe('network');
    expect(sw.api().routeOf(new Request('https://fonts.googleapis.com/css2'), ORIGIN)).toBe('network');
    const cached = (await [...sw.stores.values()][0]!.keys()).map((r) => r.url);
    expect(cached.some((u) => /\/(v1|auth|public|portal)\//.test(u))).toBe(false);
  });

  it('TEST-PWA-SW-003 offline, any page opens from the cached index.html', async () => {
    const sw = load();
    await sw.fire('install');
    sw.network.online = false;
    const res = await sw.fire('fetch', { request: sw.request('/field', { mode: 'navigate' }) });
    expect(await res!.text()).toBe(`body of ${ORIGIN}/index.html`);
  });

  it('TEST-PWA-SW-004 a build file is served from the cache without the network; a new one is fetched and kept', async () => {
    const sw = load();
    await sw.fire('install');
    sw.network.requests.length = 0;
    await sw.fire('fetch', { request: sw.request('/assets/index-abc.js') });
    expect(sw.network.requests).toEqual([]);
    // Servers send Vary: Origin and module scripts carry an Origin header the install fetch did not: Vary must not cause a miss.
    expect(sw.matchOptions.at(-1)).toEqual({ ignoreVary: true });
    await sw.fire('fetch', { request: sw.request('/assets/lazy-xyz.js') });
    sw.network.online = false;
    const again = await sw.fire('fetch', { request: sw.request('/assets/lazy-xyz.js') });
    expect(await again!.text()).toContain('lazy-xyz.js');
  });

  it('TEST-PWA-SW-005 logout (CLEAR_CACHES) deletes every cache; WARM refills the shell after the next sign-in', async () => {
    const sw = load();
    await sw.fire('install');
    expect(sw.stores.size).toBe(1);
    await sw.fire('message', { data: { type: 'CLEAR_CACHES' }, ports: [] });
    expect(sw.stores.size).toBe(0);
    await sw.fire('message', { data: { type: 'WARM' }, ports: [] });
    expect((await [...sw.stores.values()][0]!.keys()).length).toBeGreaterThan(0);
  });

  it('TEST-PWA-SW-006 activate removes the caches of older builds', async () => {
    const sw = load();
    const old = await (async () => {
      const c = new FakeCache();
      sw.stores.set('dsa-shell-000000000000', c);
      return c;
    })();
    expect(old).toBeTruthy();
    await sw.fire('install');
    await sw.fire('activate');
    expect([...sw.stores.keys()]).toEqual([sw.api().SHELL]);
  });

  it('TEST-PWA-SW-007 a push shows its title and body, and tapping it opens a path in this app only', async () => {
    const sw = load();
    const payload = {
      title: 'New lead assigned',
      body: 'A lead has been assigned to you.',
      deepLink: '/leads/lead_1',
      tag: 'lead-1',
    };
    await sw.fire('push', { data: { json: () => payload } });
    expect(sw.shown).toEqual([
      {
        title: 'New lead assigned',
        options: expect.objectContaining({
          body: payload.body,
          tag: 'lead-1',
          data: { deepLink: '/leads/lead_1' },
        }),
      },
    ]);
    for (const [link, expected] of [
      ['/leads/lead_1', '/leads/lead_1'],
      ['https://evil.example/', '/'],
      ['//evil.example/x', '/'],
      [undefined, '/'],
    ] as const) {
      await sw.fire('notificationclick', {
        notification: { close: () => undefined, data: { deepLink: link } },
      });
      expect(sw.opened.at(-1), String(link)).toBe(expected);
    }
  });
});
