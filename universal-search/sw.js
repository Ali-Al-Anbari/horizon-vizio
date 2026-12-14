// Horizon Watch service worker. Registered only by mobile.js on phones and tablets, never on TVs.
// Caches same-origin static app files only: never /api/*, cross-origin artwork, tickets or video.
"use strict";
var VERSION = "horizon-watch-m7";
var SHELL = ["/offline.html", "/icons/icon-192.png?v=3", "/manifest.webmanifest"];
var STATIC = /\.(?:js|css|svg|png|webp|webmanifest|woff2?)$/;

self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(VERSION).then(function (cache) { return cache.addAll(SHELL); })
    .then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (key) { return key.startsWith("horizon-watch-") && key !== VERSION; })
      .map(function (key) { return caches.delete(key); }));
  }).then(function () { return self.clients.claim(); }));
});

function store(request, response) {
  if (response && response.ok && response.type === "basic" && response.status === 200) {
    var copy = response.clone();
    caches.open(VERSION).then(function (cache) { return cache.put(request, copy); }).catch(function () {});
  }
  return response;
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;
  var url = new URL(request.url);
  // The /lab player route is the Video Lab worker: its pages, files and API are never handled here.
  if (url.origin !== self.location.origin || url.pathname.indexOf("/api/") === 0 || url.pathname.indexOf("/lab/") === 0) return;

  // Pages are always fetched fresh so a deploy is picked up on the next launch.
  if (request.mode === "navigate") {
    event.respondWith(fetch(request, { cache: "no-cache" }).catch(function () {
      // Rewrap: the asset host may have redirected /offline.html, and redirected responses cannot answer navigations.
      return caches.match("/offline.html").then(function (hit) {
        return hit ? hit.text().then(function (body) {
          return new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
        }) : Response.error();
      });
    }));
    return;
  }
  if (!STATIC.test(url.pathname) || url.pathname === "/sw.js") return;
  // Versioned files (?v=) never change in place: serve from cache. Others: network first, cache as offline fallback.
  if (url.searchParams.has("v")) {
    event.respondWith(caches.match(request).catch(function () { return null; }).then(function (hit) {
      return hit || fetch(request).then(function (response) { return store(request, response); });
    }));
    return;
  }
  event.respondWith(fetch(request).then(function (response) { return store(request, response); })
    .catch(function () { return caches.match(request); }));
});
