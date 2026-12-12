/*
 * Keeps the app's own files on the iPad so it opens without internet.
 * Online, every file comes fresh from the site (so updates show at once)
 * and the copy is refreshed; offline, the kept copy is used. Requests to
 * Zotero and the AI services are never touched here.
 */
const CACHE = "zr408ipad-app-v1";
const SHELL = [
  "./",
  "index.html",
  "app.js",
  "styles.css",
  "pdf.worker.min.mjs",
  "manifest.webmanifest",
  "icon-180.png",
  "icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        // Online: fresh from the site, unless it takes over 4 seconds.
        const response = await Promise.race([
          fetch(request),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("slow")), 4000),
          ),
        ]);
        if (response.ok) cache.put(request, response.clone());
        return response;
      } catch {
        const kept =
          (await cache.match(request, { ignoreSearch: true })) ||
          (request.mode === "navigate"
            ? await cache.match("index.html")
            : undefined);
        return kept || Response.error();
      }
    })(),
  );
});
