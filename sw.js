const CACHE_NAME = "chronos-plot-shell-v3";
const RUNTIME_CACHE_NAME = "chronos-plot-runtime-v1";
const MAX_RUNTIME_ENTRIES = 120;
const CORE_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/ca-logo.svg",
  "./assets/pwa-192.png",
  "./assets/pwa-512.png",
  "./assets/apple-touch-icon.png",
];

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_SHELL))
      .then(() => self.skipWaiting())
      .catch(() => undefined),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key !== CACHE_NAME &&
                key !== RUNTIME_CACHE_NAME &&
                !key.startsWith("chronos-plot-catalog-"),
            )
            .map((oldKey) => caches.delete(oldKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept cross-origin API calls (e.g. cas cloud sync worker) or non-http schemes
  if (url.origin !== self.location.origin) return;

  // Avoid bloating Cache Storage with thousands of lazy-loaded catalog plant sprites
  if (url.pathname.includes("/assets/hybrids/")) return;

  // Catalog JSON is version-cached directly in plantCatalog.ts keyed by catalogHash
  if (url.pathname.includes("/data/plants_core.json") || url.pathname.includes("/data/plants_manifest.json")) {
    return;
  }

  // Network-first for HTML navigations so deployments update promptly
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((hit) => hit || caches.match("./index.html")),
        ),
    );
    return;
  }

  // Cache-first for Vite content-hashed JS/CSS chunks (immutable!)
  if (url.pathname.includes("/assets/") && /\.(js|css)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            void caches
              .open(RUNTIME_CACHE_NAME)
              .then((cache) => cache.put(req, copy))
              .then(() => trimCache(RUNTIME_CACHE_NAME, MAX_RUNTIME_ENTRIES));
          }
          return res;
        });
      }),
    );
    return;
  }

  // Stale-while-revalidate for lightweight same-origin static shell files
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            void caches
              .open(RUNTIME_CACHE_NAME)
              .then((cache) => cache.put(req, copy))
              .then(() => trimCache(RUNTIME_CACHE_NAME, MAX_RUNTIME_ENTRIES));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    }),
  );
});
