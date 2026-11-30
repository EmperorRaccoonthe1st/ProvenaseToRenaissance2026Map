const SHELL_CACHE = "italymap-shell-v1";
const TILE_CACHE = "italymap-tiles-v1";
const MAX_TILE_ENTRIES = 450;

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./vendor/maplibre-gl.css",
  "./vendor/maplibre-gl.js",
  "./styles/tokens.css",
  "./styles/shell.css",
  "./styles/editorial.css",
  "./styles/renaissance_pastel.json",
  "./js/app.js",
  "./js/cards.js",
  "./js/data.js",
  "./js/icons.js",
  "./js/outlines.js",
  "./js/routes.js",
  "./js/search_filter.js",
  "./js/timeline.js",
  "./data/itinerary.json",
  "./data/locations.json",
  "./data/optional_spots.json",
  "./data/outlines.json",
  "./data/routes.geojson",
  "./assets/thumbnails/birth_of_venus.jpg",
  "./assets/thumbnails/donatello_david.jpg",
  "./assets/thumbnails/duomo.jpg",
  "./assets/thumbnails/fruit_and_insects.jpg",
  "./assets/thumbnails/madonna_child_angels.jpg",
  "./assets/thumbnails/michelangelo_david.jpg",
  "./assets/thumbnails/palazzo_rucellai.jpg",
  "./assets/thumbnails/pazzi_chapel.jpg",
  "./assets/thumbnails/pontormo_entombment.jpg",
  "./assets/thumbnails/uffizi.jpg",
  "./assets/thumbnails/venus_of_urbino.jpg",
  "./assets/thumbnails/vigee_le_brun_self_portrait.jpg",
  "./assets/icons/icon.svg",
  "./assets/icons/apple-touch-icon.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png"
];

function isCacheableTileRequest(url) {
  if (url.hostname === "tiles.openfreemap.org") return true;
  if (url.hostname === "s3.amazonaws.com" && url.pathname.startsWith("/elevation-tiles-prod/")) {
    return true;
  }
  return false;
}

async function trimTileCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_TILE_ENTRIES) return;
  const excess = keys.length - MAX_TILE_ENTRIES;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

async function handleSameOrigin(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (_err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const fallback = await cache.match("./index.html");
      if (fallback) return fallback;
    }
    throw _err;
  }
}

async function handleTileRequest(request) {
  const cache = await caches.open(TILE_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && (response.ok || response.type === "opaque")) {
    await cache.put(request, response.clone());
    trimTileCache(cache).catch(() => {});
  }
  return response;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("italymap-") && name !== SHELL_CACHE && name !== TILE_CACHE)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  if (url.origin === self.location.origin) {
    event.respondWith(handleSameOrigin(request));
    return;
  }

  if (isCacheableTileRequest(url)) {
    event.respondWith(handleTileRequest(request));
  }
});
