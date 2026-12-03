"use strict";

const scope = new URL(self.registration.scope);
const cachePrefix = `bricks66:${encodeURIComponent(scope.href)}:`;
// Increment this version when any file in the app shell changes.
const cacheName = `${cachePrefix}v10`;
const indexURL = new URL("index.html", scope).href;
const shellURLs = new Set([
  "index.html",
  "styles.css",
  "game.js",
  "engine.mjs",
  "telemetry-client.mjs",
  "telemetry-schema.mjs",
  "manifest.webmanifest",
  "icons/bricks-192.png",
  "icons/bricks-512.png",
  "icons/bricks-maskable-512.png",
  "icons/bricks-apple-180.png",
].map((path) => new URL(path, scope).href));

self.addEventListener("install", (event) => {
  const requests = Array.from(shellURLs, (url) => new Request(url, { cache: "reload" }));
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(cachePrefix) && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function serveShellFile(url, request) {
  const cache = await caches.open(cacheName);
  return (await cache.match(url)) ?? fetch(request);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (request.mode === "navigate") {
    url.search = "";
    url.hash = "";
    if (url.href === scope.href || url.href === indexURL) {
      event.respondWith(serveShellFile(indexURL, request));
    }
    return;
  }

  if (shellURLs.has(url.href)) {
    event.respondWith(serveShellFile(url.href, request));
  }
});
