// Keeps the whole game working without a connection. Every file it needs is
// saved when the page is first opened, and a copy is used from then on.
//
// Change the version whenever any file in the list changes, or players keep the
// old ones.

const VERSION = "v7";
const CACHE_NAME = `queens-offline-${VERSION}`;

const PAGE = "/";

const FILES = [
  PAGE,
  "/manifest.json",
  "/favicon.ico",
  "/QNS-main.png",
  "/QNS-192.png",
  "/QNS-512.png",
  "/fonts/jua-latin.woff2",
  "/css/liquid-glass.css",
  "/css/theme.css",
  "/css/style.css",
  "/js/api.js",
  "/js/app.js",
  "/js/board-view.js",
  "/js/game-screen.js",
  "/js/game-state.js",
  "/js/glass-blobs.js",
  "/js/glass-page.js",
  "/js/glass.js",
  "/js/home-demo.js",
  "/js/icons.js",
  "/js/leaderboard.js",
  "/js/levels.js",
  "/js/p2p.js",
  "/js/party-game.js",
  "/js/party.js",
  "/js/progress.js",
  "/js/puzzle.js",
  "/js/qr-code.js",
  "/js/queue.js",
  "/js/replay-format.js",
  "/js/replay-player.js",
  "/js/result-panel.js",
  "/js/score.js",
  "/js/seed.js",
  "/js/settings.js",
  "/js/share-replay.js",
  "/js/solo-game.js",
  "/js/storage.js",
  "/js/theme.js",
  "/js/ui.js",
];

// Installing: save every file, fetched fresh rather than from the browser's own
// cache, which could still hold old ones.
self.addEventListener("install", (event) => {
  async function saveFiles() {
    const cache = await caches.open(CACHE_NAME);
    const requests = FILES.map((file) => {
      return new Request(file, { cache: "reload" });
    });
    await cache.addAll(requests);
    await self.skipWaiting();
  }
  event.waitUntil(saveFiles());
});

// Activating: remove the copies an older version saved.
self.addEventListener("activate", (event) => {
  async function removeOldCaches() {
    for (const cacheName of await caches.keys()) {
      if (cacheName.startsWith("queens-offline-") && cacheName !== CACHE_NAME) {
        await caches.delete(cacheName);
      }
    }
    await self.clients.claim();
  }
  event.waitUntil(removeOldCaches());
});

// Answers from the saved copy, and from the network for anything else.
async function answerFromCache(request, savedFile) {
  const cache = await caches.open(CACHE_NAME);
  const savedResponse = await cache.match(savedFile);
  if (savedResponse !== undefined) {
    return savedResponse;
  }
  return fetch(request);
}

// Whether an address opens the game itself: the start, an invite or a replay.
function isGamePage(pathname) {
  return pathname === "/" || pathname === "/join" || pathname.startsWith("/r/");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const address = new URL(request.url);
  // Other sites and the server functions always go to the network. A saved
  // leaderboard would be out of date, and a saved relay password would be worse.
  const isOurs = address.origin === self.location.origin;
  if (request.method !== "GET" || !isOurs || address.pathname.startsWith("/api/")) {
    return;
  }
  if (request.mode === "navigate") {
    if (isGamePage(address.pathname)) {
      event.respondWith(answerFromCache(request, PAGE));
    }
    return;
  }
  if (FILES.includes(address.pathname)) {
    event.respondWith(answerFromCache(request, address.pathname));
  }
});
