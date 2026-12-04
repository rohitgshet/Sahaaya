/* SAHAAYA Phase 2 Service Worker (generated precache list via tools/build_precache.py) */

// PRECACHE_START
const CACHE_NAME = "sahaaya-vac7ad5e87449";
const PRECACHE_URLS = [
  "/",
  "/config.js",
  "/css/styles.css",
  "/icons/icon-192.svg",
  "/icons/icon-512.svg",
  "/index.html",
  "/js/api.js",
  "/js/app.js",
  "/js/csv.js",
  "/js/db.js",
  "/js/issueStatus.js",
  "/js/letter.js",
  "/js/media.js",
  "/js/repo.js",
  "/js/router.js",
  "/js/status.js",
  "/js/sync.js",
  "/js/ui.js",
  "/js/utils.js",
  "/js/views/admin.js",
  "/js/views/dashboard.js",
  "/js/views/education.js",
  "/js/views/followups.js",
  "/js/views/households.js",
  "/js/views/issues.js",
  "/js/views/login.js",
  "/js/views/patients.js",
  "/js/views/privacy.js",
  "/js/views/referrals.js",
  "/js/views/reports.js",
  "/js/views/settings.js",
  "/js/views/visits.js",
  "/manifest.json"
];
// PRECACHE_END

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("sahaaya-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Never cache or intercept requests to the API origin or /api/
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }

  // Navigation requests fall back to cached shell offline
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Cache-first for static precached assets, falling back to network
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req);
    })
  );
});
