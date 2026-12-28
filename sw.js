/* ==========================================================================
   Gastroenterology & Hepatology Phase A Question Bank — Service Worker
   Stage (c): Full offline support (app shell, question sets, images, fonts)
   + "New version available" update flow.
   Bump APP_VERSION whenever you deploy updated app files.
   ========================================================================== */

const APP_VERSION = "1.4.1";
const SHELL_CACHE = `gastro-qbank-shell-v${APP_VERSION}`;
const DATA_CACHE = "gastro-qbank-data-v1";
const MEDIA_CACHE = "gastro-qbank-media-v1";

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];

/* -------------------- Install: Pre-cache App Shell -------------------- */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  // Wait for user to click "עדכן עכשיו" (SKIP_WAITING) when replacing an active SW
});

/* -------------------- Activate: Clean Old Shell Caches -------------------- */
self.addEventListener("activate", (event) => {
  const keep = new Set([SHELL_CACHE, DATA_CACHE, MEDIA_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (!keep.has(key)) return caches.delete(key);
            return null;
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

/* -------------------- Messages from App -------------------- */
self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  // Proactively cache question images discovered after first load
  if (msg.type === "CACHE_URLS" && Array.isArray(msg.urls) && msg.urls.length > 0) {
    event.waitUntil(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        for (const rawUrl of msg.urls) {
          try {
            const req = new Request(rawUrl, { mode: "cors" });
            const existing = await cache.match(req);
            if (!existing) {
              const resp = await fetch(req);
              if (resp && resp.ok) await cache.put(req, resp.clone());
            }
          } catch {
            // Ignore unreachable optional assets without breaking offline cache
          }
        }
      })
    );
  }
});

/* -------------------- Fetch Routing -------------------- */
function isImageOrFontRequest(request, url) {
  if (request.destination === "image" || request.destination === "font") return true;
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") return true;
  return /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf)$/i.test(url.pathname);
}

function isQuestionJsonRequest(url) {
  return url.origin === self.location.origin && /\/questions\/.+\.json$/i.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // 1. Question JSON files: Network-first with offline cache fallback
  if (isQuestionJsonRequest(url)) {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(DATA_CACHE).then((cache) => cache.put(request, copy));
          }
          return resp;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // 2. Images & Fonts: Cache-first, then network + save to MEDIA_CACHE
  if (isImageOrFontRequest(request, url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((resp) => {
            if (resp && (resp.ok || resp.type === "opaque")) {
              const copy = resp.clone();
              caches.open(MEDIA_CACHE).then((cache) => cache.put(request, copy));
            }
            return resp;
          })
          .catch(() => cached || Response.error());
      })
    );
    return;
  }

  // 3. Same-origin App Shell & Navigation: Cache-first with offline fallback to index.html
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((resp) => {
            if (resp && resp.ok) {
              const copy = resp.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
            }
            return resp;
          })
          .catch(() => {
            if (request.mode === "navigate") {
              return caches.match("./index.html");
            }
            return Response.error();
          });
      })
    );
  }
});
