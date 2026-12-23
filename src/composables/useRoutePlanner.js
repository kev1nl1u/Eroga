import { computed, ref, shallowRef, watch } from 'vue'
import { loadCorridor } from '../lib/corridor'
import { geocodeOne } from '../lib/geocode'
import {
  extractUrl,
  isCoordinate,
  isGoogleMapsLink,
  needsResolution,
  parseCoordinate,
  parseGoogleMapsDirections,
} from '../lib/gmapsLink'
import { fetchRoutes } from '../lib/routing'
import { stationsInPolygon } from '../lib/stations'

/**
 * Route search: endpoints in, routes and the stations along the active one out. Results are cached
 * per route at the widest detour fetched so far, so narrowing the detour never hits the network.
 */
export function useRoutePlanner(prefs) {
  const from = ref(null)
  const to = ref(null)
  const via = ref([])
  const routes = shallowRef([])
  const activeIndex = ref(0)
  const status = ref('idle') // idle | routing | loading | ready | error
  const error = ref('')
  const progress = ref({ done: 0, total: 0 })
  const hits = shallowRef([])
  const partial = ref(false)
  const preferTollFree = ref(false)

  const cache = new Map()
  let routeAbort = null
  let corridorAbort = null

  const activeRoute = computed(() => routes.value[activeIndex.value] ?? null)
  const ready = computed(() => Boolean(from.value && to.value))

  function reset() {
    routeAbort?.abort()
    corridorAbort?.abort()
    routes.value = []
    hits.value = []
    cache.clear()
    status.value = 'idle'
    error.value = ''
    progress.value = { done: 0, total: 0 }
  }

  async function compute() {
    if (!ready.value) return
    reset()
    routeAbort = new AbortController()
    const { signal } = routeAbort
    status.value = 'routing'
    try {
      const points = [from.value, ...via.value, to.value]
      const found = await fetchRoutes(points, { signal })
      if (signal.aborted) return
      routes.value = found
      let index = 0
      if (preferTollFree.value) {
        const free = found.findIndex((route) => route.toll === false)
        if (free > -1) index = free
      }
      activeIndex.value = index
      await loadStations()
    } catch (err) {
      if (signal.aborted) return
      status.value = 'error'
      error.value = err.message || 'Impossibile calcolare il percorso'
    }
  }

  async function loadStations() {
    const route = activeRoute.value
    if (!route) return
    corridorAbort?.abort()
    corridorAbort = new AbortController()
    const { signal } = corridorAbort
    const radius = prefs.detour
    const cached = cache.get(route.id)

    if (cached && cached.radius >= radius) {
      hits.value = cached.hits.filter((hit) => hit.off <= radius)
      partial.value = cached.failed > 0
      status.value = 'ready'
      return
    }

    status.value = 'loading'
    error.value = ''
    hits.value = []
    progress.value = { done: 0, total: 0 }
    try {
      const result = await loadCorridor(route.coords, radius, {
        fetchPolygon: stationsInPolygon,
        signal,
        onProgress({ done, total, hits: found }) {
          if (signal.aborted) return
          progress.value = { done, total }
          hits.value = found
        },
      })
      if (signal.aborted) return
      if (result.failed === result.chunks) throw new Error('Servizio prezzi non raggiungibile')
      cache.set(route.id, { radius, hits: result.hits, failed: result.failed })
      hits.value = result.hits
      partial.value = result.failed > 0
      status.value = 'ready'
    } catch (err) {
      if (signal.aborted) return
      status.value = 'error'
      error.value = err.message || 'Impossibile caricare i distributori'
    } finally {
      if (!signal.aborted) progress.value = { done: 0, total: 0 }
    }
  }

  function selectRoute(index) {
    if (index === activeIndex.value || !routes.value[index]) return
    activeIndex.value = index
    loadStations()
  }

  function swap() {
    const start = from.value
    from.value = to.value
    to.value = start
    via.value = [...via.value].reverse()
  }

  function setEndpoint(which, place) {
    // Stops imported from a link belong to the original pair of endpoints.
    via.value = []
    preferTollFree.value = false
    if (which === 'from') from.value = place
    else to.value = place
  }

  /**
   * Imports a Google Maps directions link (full or maps.app.goo.gl): its stops are geocoded and the
   * route is rebuilt through them. Google's own polyline is not public, but with the same stops the
   * road almost always matches.
   */
  async function importLink(text, near) {
    const raw = extractUrl(text) || String(text).trim()
    if (!isGoogleMapsLink(raw)) return false
    let url = raw
    if (needsResolution(raw)) {
      const response = await fetch(`/api/resolve-link?url=${encodeURIComponent(raw)}`)
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.url) throw new Error(data.error || 'Link abbreviato non valido')
      url = data.url
    }
    const { stops, preferences } = parseGoogleMapsDirections(url)
    const resolved = []
    for (const stop of stops) {
      if (isCoordinate(stop)) {
        const { lat, lng } = parseCoordinate(stop)
        resolved.push({ id: `c${lat},${lng}`, title: stop, detail: '', lat, lng })
        continue
      }
      const place = await geocodeOne(stop, { near })
      if (!place) throw new Error(`Tappa non trovata: ${stop}`)
      resolved.push({ ...place, title: stop.split(',')[0] })
    }
    via.value = resolved.slice(1, -1)
    preferTollFree.value = preferences.avoidTolls
    from.value = resolved[0]
    to.value = resolved.at(-1)
    return true
  }

  watch([from, to], () => {
    if (ready.value) compute()
    else reset()
  })
  watch(
    () => prefs.detour,
    () => {
      if (routes.value.length) loadStations()
    },
  )

  return {
    from,
    to,
    via,
    routes,
    activeIndex,
    activeRoute,
    status,
    error,
    progress,
    hits,
    partial,
    preferTollFree,
    compute,
    selectRoute,
    swap,
    setEndpoint,
    importLink,
    retry: () => (routes.value.length ? loadStations() : compute()),
    clear() {
      from.value = null
      to.value = null
      via.value = []
      reset()
    },
  }
}
