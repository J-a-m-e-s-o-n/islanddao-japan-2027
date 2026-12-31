/*
 * Lets the planner open underground. The page comes fresh from the network
 * unless that's slow or missing, then from the last copy. Trip data never goes
 * in here: the page keeps its own copy, and clears it when someone signs out.
 *
 * The saved page and the files it's built from must always match. A new page
 * is only kept once every file it names is kept too.
 */
const CACHE = 'shell-v1';
const PATIENCE_MS = 3000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const isBuilt = (path) => path.startsWith('/_astro/');

/** The page tells us which built files it loaded. */
async function keepSet(files) {
  const cache = await caches.open(CACHE);
  const page = await fetch('/', { cache: 'no-cache' });
  if (!page.ok) return;
  const named = (await page.clone().text()).match(/\/_astro\/[\w.@-]+/g) ?? [];
  // A newer version went live since this page loaded. Leave the old set alone;
  // the next visit brings a matching one.
  if (!named.every((f) => /\.(webp|jpg|png)$/.test(f) || files.includes(f))) return;
  const all = [...new Set([...files, ...named])];
  for (const f of all) {
    if (await cache.match(f)) continue;
    const res = await fetch(f);
    if (!res.ok) return;
    await cache.put(f, res);
  }
  await cache.put('/', page);
  for (const req of await cache.keys()) {
    const { pathname } = new URL(req.url);
    if (isBuilt(pathname) && !all.includes(pathname)) await cache.delete(req);
  }
}
self.addEventListener('message', (e) => {
  if (Array.isArray(e.data?.files)) e.waitUntil(keepSet(e.data.files.filter(isBuilt)).catch(() => {}));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Built files have their content in the name, so a saved copy is never stale.
  if (isBuilt(url.pathname)) {
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request)));
    return;
  }
  if (url.pathname !== '/') return;
  e.respondWith((async () => {
    const saved = await caches.match('/');
    const fresh = fetch(e.request);
    if (!saved) return fresh;
    const slow = new Promise((done) => setTimeout(done, PATIENCE_MS, saved));
    return Promise.race([fresh, slow]).catch(() => saved);
  })());
});
