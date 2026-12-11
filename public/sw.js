/**
 * Service worker: makes the app installable, quick to start, and friendly
 * when there's no connection. Plain JavaScript because the browser loads it
 * directly from /sw.js (no bundler). Registered by lib/pwa.ts, in production
 * builds only.
 *
 * What it does with each request (same-origin GET requests only; everything
 * else, like the WebSocket, map tiles and POSTs, goes straight to the network):
 *
 *  - /_next/static/...  build files. Their names contain a hash of their
 *    content, so a cached copy is always correct: cache first, network second.
 *  - Page navigations: network first, so you always get the current version.
 *    If the network fails, show the offline page instead of the browser's
 *    error page. Pages themselves are not cached: the world is live, a stale
 *    copy would only mislead.
 *  - Icons and the manifest: answer from the cache, refresh it in the
 *    background ("stale while revalidate").
 *
 * Two caches: CORE (offline page with its files, icons, manifest; filled at
 * install, never trimmed) and STATIC (build files cached as they're used,
 * trimmed so it doesn't grow with every deploy).
 *
 * Bump VERSION when this file's caching rules change; the old caches are then
 * deleted when the new worker takes over.
 */
const VERSION = "v1";
const CORE = `arslashplace-core-${VERSION}`;
const STATIC = `arslashplace-static-${VERSION}`;
const OFFLINE_URL = "/offline";
/** Small files kept ready from the start. */
const PRECACHE = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png"];
/** Build files kept at most (oldest dropped first), so the cache doesn't grow with every deploy. */
const MAX_STATIC_ENTRIES = 300;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CORE);
      await cache.addAll(PRECACHE);
      await precacheOfflinePage(cache);
      await self.skipWaiting(); // take over without waiting for old tabs to close
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("arslashplace-") && key !== CORE && key !== STATIC) await caches.delete(key);
      }
      await self.clients.claim(); // control already-open pages too
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // map tiles, fonts etc.: the browser's own cache

  if (request.mode === "navigate") {
    event.respondWith(networkOrOfflinePage(request));
  } else if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  } else if (PRECACHE.includes(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event, request));
  }
  // Anything else: not handled here, so the browser fetches it normally.
});

/**
 * Caches the offline page and the build files it needs (its CSS and JS),
 * found by looking for /_next/static/ links in its HTML.
 */
async function precacheOfflinePage(cache) {
  const response = await fetch(OFFLINE_URL, { cache: "no-store" });
  if (!response.ok) throw new Error(`Couldn't fetch ${OFFLINE_URL}: ${response.status}`);
  const html = await response.clone().text();
  await cache.put(OFFLINE_URL, response);
  const assets = new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) ?? []);
  await Promise.all(
    [...assets].map(async (path) => {
      const asset = await fetch(path);
      if (asset.ok) await cache.put(path, asset);
    }),
  );
}

async function networkOrOfflinePage(request) {
  try {
    return await fetch(request);
  } catch {
    const cache = await caches.open(CORE);
    return (await cache.match(OFFLINE_URL)) ?? Response.error();
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request); // looks in both caches
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(STATIC);
    await cache.put(request, response.clone());
    await trimStaticEntries(cache);
  }
  return response;
}

async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(CORE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok) return cache.put(request, response.clone()).then(() => response);
      return response;
    })
    .catch(() => cached);
  event.waitUntil(refresh); // keep the worker alive until the refresh is stored
  return cached ?? refresh;
}

/** Drops the oldest build files once STATIC holds more than MAX_STATIC_ENTRIES. */
async function trimStaticEntries(cache) {
  const keys = await cache.keys(); // oldest first
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_STATIC_ENTRIES))) await cache.delete(old);
}
