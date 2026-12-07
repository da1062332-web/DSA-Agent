/* P3-02 service worker (owner: Dipanshu). Plain JS with no imports: the build (vite-plugin.ts) replaces __PWA_BUILD__ with the build
 * id and __PWA_PRECACHE__ with the hashed files of that build, and emits it as /sw.js. It is not used in `npm run dev`.
 *
 *   App shell: index.html, the manifest, the icons and the build's own files are cached at install, so the app opens with no
 *              signal. Navigation is network first, falling back to the cached index.html. Static files are cache first.
 *   API:       /v1, /auth, /public and /portal are never answered from or stored in a cache: responses carry personal data.
 *              Offline, those requests fail as they would without a service worker, and the app's own queue (offline-queue.ts)
 *              holds what the user entered.
 *   Logout:    the page posts CLEAR_CACHES and every cache is deleted; WARM refills the shell after the next sign-in.
 *   Push:      shows the title and body only, and opens the deep link (a path in this app) when tapped.
 */
/* global self, caches, fetch, URL, Response, __PWA_PRECACHE__ */
const BUILD = '__PWA_BUILD__';
const PRECACHE = __PWA_PRECACHE__;
const SHELL = `dsa-shell-${BUILD}`;
const PREFIX = 'dsa-shell-';
const CORE = ['/index.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
const NEVER_CACHED = ['/v1/', '/auth/', '/public/', '/portal/'];
const MAX_ENTRIES = 300;

async function warm() {
  const cache = await caches.open(SHELL);
  // One file that fails to download must not stop the rest from being cached.
  await Promise.all(
    [...new Set([...CORE, ...PRECACHE])].map((url) =>
      fetch(url, { cache: 'no-cache' })
        .then((res) => (res.ok ? cache.put(url, res) : undefined))
        .catch(() => undefined),
    ),
  );
}

async function clearAll() {
  const keys = await caches.keys();
  await Promise.all(keys.map((k) => caches.delete(k)));
}

async function trim(cache) {
  const keys = await cache.keys();
  const extra = keys.length - MAX_ENTRIES;
  for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(warm().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== SHELL).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

/** What the worker does with a request: 'network' (leave it alone), 'navigate' or 'static'. Exposed for the tests. */
function routeOf(request, origin) {
  if (request.method !== 'GET') return 'network';
  const url = new URL(request.url);
  if (url.origin !== origin) return 'network';
  if (NEVER_CACHED.some((p) => url.pathname.startsWith(p))) return 'network';
  if (request.mode === 'navigate') return 'navigate';
  return 'static';
}

async function navigate(request) {
  try {
    return await fetch(request);
  } catch {
    const cached = await caches.match('/index.html', { ignoreVary: true });
    return cached ?? new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function staticFile(request) {
  // ignoreVary: servers send Vary: Origin, and a module script asks with an Origin header the install-time fetch did not have.
  const cached = await caches.match(request, { ignoreVary: true });
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    const cache = await caches.open(SHELL);
    await cache.put(request, res.clone());
    await trim(cache);
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const route = routeOf(event.request, self.location.origin);
  if (route === 'navigate') event.respondWith(navigate(event.request));
  else if (route === 'static') event.respondWith(staticFile(event.request));
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  const done = (p) => {
    const port = event.ports && event.ports[0];
    event.waitUntil(p.then(() => port && port.postMessage({ ok: true })));
  };
  if (type === 'CLEAR_CACHES') done(clearAll());
  else if (type === 'WARM') done(warm());
});

/** A path inside this app, or '/' for anything else (a push must never open another site). */
function safeLink(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : '/';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' ? data.title : 'DSA CRM';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : undefined,
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { deepLink: safeLink(data.deepLink) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = safeLink(event.notification.data && event.notification.data.deepLink);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) return win.focus().then((w) => (w && w.navigate ? w.navigate(link) : undefined));
      return self.clients.openWindow(link);
    }),
  );
});

// For the unit tests, which load this file in a sandbox with a fake `self`.
if (self.__PWA_TEST__) self.__PWA_TEST__.expose({ routeOf, safeLink, SHELL });
