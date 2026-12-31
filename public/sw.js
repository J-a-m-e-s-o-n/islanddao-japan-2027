/*
 * Lets the planner open underground. Pages are fetched fresh when there's a
 * connection and from the last copy when there isn't. Trip data never goes in
 * here: the page keeps its own copy, and clears it when someone signs out.
 */
const CACHE = 'shell-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const keep = async (req, res) => {
  if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
  return res;
};

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Built files have their content in the name, so a saved copy is never stale.
  if (url.pathname.startsWith('/_astro/')) {
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((r) => keep(e.request, r))));
    return;
  }
  e.respondWith(
    fetch(e.request)
      .then((r) => keep(e.request, r))
      .catch(async () => (await caches.match(e.request)) ?? Response.error())
  );
});
