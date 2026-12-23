// Eroga service worker: the app shell and the map work offline-first, prices never do.
//  - pages: network first, cached shell when offline
//  - hashed assets, brand logos, icons, map fonts and sprites: cache first (they never change)
//  - map style and tile index: stale while revalidate
//  - map tiles: cache first, trimmed to a fixed number of entries
//  - prices, search, routing: straight to the network

const VERSION = 'v2'
const SHELL = `eroga-shell-${VERSION}`
const STATIC = `eroga-static-${VERSION}`
const TILES = `eroga-tiles-${VERSION}`
const MAX_TILES = 900
const KEEP = new Set([SHELL, STATIC, TILES])

// The first visit loads its scripts before this worker exists: fetch the shell and every hashed
// asset it references (entry, map chunk, fonts) now, so the second visit works offline.
async function precache() {
  const response = await fetch('/', { cache: 'no-cache' })
  if (!response.ok) return
  const html = await response.clone().text()
  await (await caches.open(SHELL)).put('/', response)
  const assets = [...new Set(html.match(/\/assets\/[\w.-]+/g) ?? [])]
  await (await caches.open(STATIC)).addAll(assets)
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precache()
      .catch(() => {})
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !KEEP.has(key)).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

async function networkFirstPage(request) {
  const cache = await caches.open(SHELL)
  try {
    const response = await fetch(request)
    if (response.ok) cache.put('/', response.clone())
    return response
  } catch {
    return (await cache.match('/')) ?? Response.error()
  }
}

async function cacheFirst(request, name) {
  const cache = await caches.open(name)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok) cache.put(request, response.clone())
  return response
}

async function staleWhileRevalidate(request, name) {
  const cache = await caches.open(name)
  const hit = await cache.match(request)
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone())
      return response
    })
    .catch(() => hit ?? Response.error())
  return hit ?? refresh
}

let trimming = null
function trimTiles() {
  trimming ??= caches
    .open(TILES)
    .then(async (cache) => {
      const keys = await cache.keys()
      // Cache keys come back in insertion order: drop the oldest.
      await Promise.all(
        keys.slice(0, Math.max(0, keys.length - MAX_TILES)).map((key) => cache.delete(key)),
      )
    })
    .finally(() => (trimming = null))
}

async function tile(request) {
  const cache = await caches.open(TILES)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok) {
    cache.put(request, response.clone()).then(trimTiles)
  }
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') return event.respondWith(networkFirstPage(request))
    if (/^\/(assets|brands|icons)\//.test(url.pathname) || url.pathname === '/favicon.svg') {
      return event.respondWith(cacheFirst(request, STATIC))
    }
    return
  }

  if (url.hostname === 'tiles.openfreemap.org') {
    if (url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/sprites/')) {
      return event.respondWith(cacheFirst(request, STATIC))
    }
    if (url.pathname.startsWith('/styles/') || url.pathname === '/planet') {
      return event.respondWith(staleWhileRevalidate(request, STATIC))
    }
    // Vector and raster tiles: their URLs carry the data version, so a hit is never stale.
    return event.respondWith(tile(request))
  }
})
