<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { LoaderCircle, LocateFixed, Moon, RefreshCw, Sun, ZoomOut } from '@lucide/vue'
import BottomSheet from './components/BottomSheet.vue'
import FuelBar from './components/FuelBar.vue'
import ResultList from './components/ResultList.vue'
import SearchBar from './components/SearchBar.vue'
import { useArea } from './composables/useArea'
import { useGeolocation } from './composables/useGeolocation'
import { rememberPlace, usePrefs } from './composables/usePrefs'
import { useRoutePlanner } from './composables/useRoutePlanner'
import { useTheme } from './composables/useTheme'
import { fuelLabel, pickPrice } from './lib/fuels'
import { MAX_VIEW_DEG2, viewArea } from './lib/areaLoader'
import { onPinVerdict, pinVerdict, verifyPins } from './lib/pinCheck'
import { boundsOf, haversineKm } from './lib/geo'
import { TIER_BEST, TIER_HIGH, TIER_LOW, TIER_MID, pillId } from './map/tiers'
import { PAGES } from '../seo.config.js'

const prefs = usePrefs()
const { dark, toggle: toggleTheme } = useTheme(prefs)
const geo = useGeolocation()
const area = useArea()
const planner = useRoutePlanner(prefs)

const ROUTE_PATHS = new Set(['/percorso', '/route'])
const pathMode = () => (ROUTE_PATHS.has(location.pathname.replace(/\/+$/, '')) ? 'route' : 'area')
// Read once: the address bar is rewritten as soon as the app mounts.
const initialParams = new URLSearchParams(location.search)

const mode = ref(pathMode())
const place = shallowRef(null)
const selectedId = ref(null)
const selectedStation = shallowRef(null)
const hoveredId = ref(null)
const snap = ref('peek')
const sheetMetrics = ref({ peek: 0, visible: 0 })
const topHeight = ref(0)
const plannerExpanded = ref(false)
const mapReady = ref(false)
const mapFailed = ref(false)
const toast = ref({ text: '', busy: false })

const wideQuery = window.matchMedia('(min-width: 768px)')
const wide = ref(wideQuery.matches)
const onWideChange = (event) => (wide.value = event.matches)
wideQuery.addEventListener('change', onWideChange)

const mapEl = ref(null)
const topEl = ref(null)
const sheet = ref(null)
const plannerRef = ref(null)

/** Route mode and the station sheet arrive after the first paint, then render synchronously. */
const deferred = shallowRef(null)
let deferredLoad = null
function loadDeferred() {
  deferredLoad ??= import('./components/deferred').then((module) => (deferred.value = module))
  return deferredLoad
}
let map = null
const mapQueue = []
/** Camera moves requested before the map chunk has loaded run as soon as it exists. */
function onMap(action) {
  if (map) action(map)
  else mapQueue.push(action)
}

// --- results ---------------------------------------------------------------------------------------

const reference = computed(() => place.value ?? geo.position.value ?? null)

// Bumped when a background check finds out where a pin really is.
const pinTick = ref(0)

/**
 * A station where it really is. A pin found far from its own address moves to the address when
 * the house number was found, and drops out when only the street was: it is not where it says.
 */
function placed(station) {
  const verdict = pinVerdict(station)
  if (!verdict?.moved) return station
  return verdict.exact ? { ...station, lat: verdict.lat, lng: verdict.lng, moved: verdict } : null
}

const areaEntries = computed(() => {
  void pinTick.value
  const out = []
  const origin = reference.value
  for (const raw of area.stations.value) {
    const station = placed(raw)
    if (!station) continue
    const pick = pickPrice(station.prices, prefs.fuel, prefs.service)
    if (!pick) continue
    out.push({
      station,
      price: pick.price,
      served: pick.served,
      km: origin ? haversineKm(origin.lat, origin.lng, station.lat, station.lng) : null,
    })
  }
  return out
})

const areaVisible = computed(() => {
  const bounds = area.view.value?.bounds
  if (!bounds || area.status.value === 'wide') return []
  return areaEntries.value.filter(
    ({ station: s }) =>
      s.lat >= bounds.south &&
      s.lat <= bounds.north &&
      s.lng >= bounds.west &&
      s.lng <= bounds.east,
  )
})

const routeEntries = computed(() => {
  void pinTick.value
  const out = []
  for (const hit of planner.hits.value) {
    // Distance along and off the route came from the pin: a wrong pin means a wrong answer.
    if (pinVerdict(hit.station)?.moved) continue
    const pick = pickPrice(hit.station.prices, prefs.fuel, prefs.service)
    if (!pick) continue
    out.push({
      station: hit.station,
      price: pick.price,
      served: pick.served,
      along: hit.along,
      off: hit.off,
      km: null,
    })
  }
  return out
})

const sortKey = computed(() => (mode.value === 'area' ? prefs.sortArea : prefs.sortRoute))
const canSortByDistance = computed(() => mode.value === 'route' || Boolean(reference.value))

const listEntries = computed(() => {
  const list = mode.value === 'area' ? [...areaVisible.value] : [...routeEntries.value]
  if (sortKey.value === 'distance' && reference.value) {
    list.sort((a, b) => a.km - b.km || a.price - b.price)
  } else if (sortKey.value === 'trip') {
    list.sort((a, b) => a.along - b.along)
  } else if (mode.value === 'route') {
    list.sort((a, b) => a.price - b.price || a.off - b.off || a.along - b.along)
  } else {
    list.sort((a, b) => a.price - b.price || (a.km ?? 0) - (b.km ?? 0))
  }
  return list
})

/** Price tiers relative to what is on screen: the cheapest, the cheaper quarter, the dearer quarter. */
const tierOf = computed(() => {
  const prices = Float64Array.from(listEntries.value, (entry) => entry.price).sort()
  if (!prices.length) return () => TIER_MID
  const min = prices[0]
  const at = (q) => prices[Math.floor(q * (prices.length - 1))]
  const low = at(0.25)
  const high = at(0.75)
  const flat = prices.at(-1) - min < 0.002
  return (price) => {
    if (flat) return TIER_MID
    if (price <= min + 0.0005) return TIER_BEST
    if (prices.length < 4) return TIER_MID
    if (price <= low) return TIER_LOW
    if (price >= high) return TIER_HIGH
    return TIER_MID
  }
})

const mapEntries = computed(() => (mode.value === 'area' ? areaEntries.value : routeEntries.value))

// The few cheapest on screen get their pin checked against their address once the view settles.
let verifyTimer = 0
watch(listEntries, (entries) => {
  clearTimeout(verifyTimer)
  verifyTimer = setTimeout(() => {
    if (busy.value) return
    const cheapest = entries
      .filter((entry) => !entry.station.moved)
      .sort((a, b) => a.price - b.price)
      .slice(0, 3)
    verifyPins(cheapest.map((entry) => entry.station))
  }, 1200)
})

const stopPinVerdicts = onPinVerdict((id) => {
  pinTick.value++
  // An open sheet follows its station to the corrected spot.
  if (selectedId.value !== null && String(selectedId.value) === String(id)) {
    selectedStation.value = findStation(id) ?? selectedStation.value
  }
})

const stationFeatures = computed(() => {
  const tier = tierOf.value
  const isDark = dark.value
  return {
    type: 'FeatureCollection',
    features: mapEntries.value.map(({ station, price }) => {
      const milli = Math.round(price * 1000)
      const t = tier(price)
      return {
        type: 'Feature',
        properties: { id: station.id, p: milli, t, img: pillId(milli, t, isDark) },
        geometry: { type: 'Point', coordinates: [station.lng, station.lat] },
      }
    }),
  }
})

const selectedEntry = computed(() => {
  const id = selectedId.value
  if (id === null) return null
  return mapEntries.value.find((entry) => entry.station.id === id) ?? null
})

// --- status shown in the panel ----------------------------------------------------------------------

const count = computed(() => listEntries.value.length)
const fuelName = computed(() => fuelLabel(prefs.fuel))

const busy = computed(() =>
  mode.value === 'area'
    ? area.status.value === 'loading'
    : planner.status.value === 'routing' || planner.status.value === 'loading',
)

const routeProgress = computed(() => {
  const { done, total } = planner.progress.value
  return total ? done / total : 0
})

const view = computed(() => {
  if (selectedStation.value) return 'detail'
  if (mode.value === 'area') {
    const status = area.status.value
    if (status === 'wide') return 'wide'
    if (!area.view.value) return 'loading'
    if (count.value) return 'list'
    if (status === 'error') return 'error'
    if (status === 'loading') return 'loading'
    return 'empty'
  }
  const status = planner.status.value
  if (status === 'idle') return 'route-idle'
  if (status === 'error' && !count.value) return 'error'
  if (count.value) return 'list'
  if (status === 'routing' || status === 'loading') return 'loading'
  return 'empty'
})

const sheetHidden = computed(() => !wide.value && view.value === 'route-idle')
const showSummary = computed(() => ['list', 'loading'].includes(view.value))
/** A view this small can be zoomed out once and still be searched. */
const canWidenArea = computed(() => {
  const bounds = area.view.value?.bounds
  return Boolean(bounds) && viewArea(bounds) * 4 <= MAX_VIEW_DEG2
})
const partial = computed(() =>
  mode.value === 'area' ? area.partial.value && !busy.value : planner.partial.value,
)
const errorText = computed(() => (mode.value === 'area' ? area.error.value : planner.error.value))

const plannerCollapsed = computed(
  () =>
    !wide.value &&
    mode.value === 'route' &&
    planner.routes.value.length > 0 &&
    !plannerExpanded.value,
)

// --- feedback ---------------------------------------------------------------------------------------

let toastTimer = 0
function showToast(text, { busy = false, ms = 3200 } = {}) {
  clearTimeout(toastTimer)
  toast.value = { text, busy }
  if (ms) toastTimer = setTimeout(hideToast, ms)
}
function hideToast() {
  clearTimeout(toastTimer)
  toast.value = { text: '', busy: false }
}

// --- history: the back button closes what the user opened ------------------------------------------

let depth = 0
let jumping = false

const ME = '~'
const encodePlace = (item) =>
  [item.lat.toFixed(5), item.lng.toFixed(5), item.isMe ? ME : item.title].join(',')

function parsePlace(text) {
  const [lat, lng, ...rest] = String(text).split(',')
  const position = { lat: Number(lat), lng: Number(lng) }
  if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng)) return null
  const title = rest.join(',').trim()
  if (title === ME) return mePlace(position)
  return {
    id: `u${position.lat},${position.lng}`,
    title: title || `${position.lat.toFixed(4)}, ${position.lng.toFixed(4)}`,
    detail: '',
    ...position,
  }
}

/** The address bar carries the trip and the open station, so a reload or a shared link restores them. */
function urlFor({ mode: nextMode, detail }) {
  const params = new URLSearchParams()
  if (nextMode === 'route') {
    if (planner.from.value) params.set('da', encodePlace(planner.from.value))
    for (const stop of planner.via.value) params.append('via', encodePlace(stop))
    if (planner.to.value) params.set('a', encodePlace(planner.to.value))
  }
  const station = detail ? selectedStation.value : null
  if (station) {
    params.set('s', station.id)
    params.set('at', `${station.lat.toFixed(5)},${station.lng.toFixed(5)}`)
  }
  // Commas and tildes are legal in a query: keeping them readable makes the link legible.
  const query = params.toString().replace(/%2C/gi, ',').replace(/%7E/gi, '~')
  return `${nextMode === 'route' ? '/percorso' : '/'}${query ? `?${query}` : ''}`
}

function push(state) {
  history.pushState({ eroga: true, ...state }, '', urlFor(state))
  depth++
}

function replace(state) {
  history.replaceState({ eroga: true, ...state }, '', urlFor(state))
}

function onPopState(event) {
  const state = event.state
  if (jumping) {
    jumping = false
    depth = 0
    clearSelection()
    setMode('area')
    replace({ mode: 'area', detail: false })
    return
  }
  depth = Math.max(0, depth - 1)
  if (!state?.detail) clearSelection()
  setMode(state?.mode ?? pathMode())
}

// --- selection --------------------------------------------------------------------------------------

function clearSelection() {
  selectedId.value = null
  selectedStation.value = null
}

function findStation(id) {
  const key = String(id)
  const match = (station) => String(station.id) === key
  return (
    mapEntries.value.find((entry) => match(entry.station))?.station ??
    area.stations.value.find(match) ??
    planner.hits.value.find((hit) => match(hit.station))?.station ??
    null
  )
}

function select(id) {
  const station = findStation(id)
  if (!station) return
  loadDeferred()
  const wasOpen = selectedId.value !== null
  selectedId.value = station.id
  selectedStation.value = station
  hoveredId.value = null
  plannerExpanded.value = false
  if (wasOpen) replace({ mode: mode.value, detail: true })
  else push({ mode: mode.value, detail: true })
  if (!wide.value && snap.value === 'peek') snap.value = 'half'
  sheet.value?.scrollTop()
  nextTick(() => {
    const bottom = wide.value ? 0 : sheetMetrics.value.visible
    map?.reveal(station, { minZoom: mode.value === 'route' ? 11 : 13, bottom })
  })
}

function closeDetail() {
  if (selectedId.value === null) return
  if (history.state?.detail && depth > 0) history.back()
  else {
    clearSelection()
    replace({ mode: mode.value, detail: false })
  }
}

// --- modes ------------------------------------------------------------------------------------------

function setMode(next) {
  if (mode.value === next) return
  mode.value = next
  hoveredId.value = null
  sheet.value?.scrollTop()
  if (next === 'area' && map) area.setView(map.view())
}

// The tab and the history entries name the page the address bar shows.
watch(
  mode,
  (next) => {
    const path = next === 'route' ? '/percorso' : '/'
    document.title = PAGES.find((page) => page.path === path).title
  },
  { immediate: true },
)

const mePlace = (position) => ({
  id: 'me',
  title: 'La mia posizione',
  detail: '',
  lat: position.lat,
  lng: position.lng,
  isMe: true,
})

async function enterRoute({ prefill = true } = {}) {
  clearSelection()
  if (mode.value !== 'route') {
    push({ mode: 'route', detail: false })
    setMode('route')
  }
  plannerExpanded.value = true
  snap.value = 'peek'
  if (!prefill) return
  if (!planner.to.value && place.value) planner.setEndpoint('to', place.value)
  if (!planner.from.value && geo.position.value)
    planner.setEndpoint('from', mePlace(geo.position.value))
  else if (!planner.from.value && geo.permission.value === 'granted') fromMe({ quiet: true })
  if (!deferred.value) await loadDeferred()
  await nextTick()
  if (!planner.to.value) plannerRef.value?.focus(planner.from.value ? 'to' : 'from')
}

function exitRoute() {
  clearSelection()
  if (depth > 0) {
    jumping = true
    history.go(-depth)
  } else {
    setMode('area')
    replace({ mode: 'area', detail: false })
  }
}

// --- actions ----------------------------------------------------------------------------------------

async function locateMe() {
  try {
    const position = await geo.locate()
    if (mode.value === 'area') place.value = null
    onMap((m) => m.flyTo(position, nearZoom()))
  } catch (error) {
    showToast(error.message)
  }
}

async function fromMe({ quiet = false } = {}) {
  try {
    const position = await geo.locate()
    planner.setEndpoint('from', mePlace(position))
  } catch (error) {
    if (!quiet) showToast(error.message)
  }
}

function choosePlace(next) {
  place.value = next
  if (!next) return
  rememberPlace(next)
  onMap((m) =>
    next.area && next.bounds ? m.fitBounds(next.bounds, { maxZoom: 14 }) : m.flyTo(next, 15),
  )
}

function chooseEndpoint(which, next) {
  if (next && !next.isMe) rememberPlace(next)
  planner.setEndpoint(which, next)
}

async function importLink(text) {
  if (mode.value !== 'route') enterRoute({ prefill: false })
  showToast('Importo il percorso…', { busy: true, ms: 0 })
  try {
    const near = reference.value ?? map?.view().center
    const ok = await planner.importLink(text, near)
    if (ok) hideToast()
    else showToast('Link non riconosciuto')
  } catch (error) {
    showToast(error.message || 'Impossibile importare il link')
  }
}

function setSort(value) {
  if (mode.value === 'area') prefs.sortArea = value
  else prefs.sortRoute = value
  sheet.value?.scrollTop()
}

function retry() {
  if (mode.value === 'area') area.reload()
  else planner.retry()
}

function clearVia() {
  planner.via.value = []
  planner.compute()
}

/** About 2–3 km across: enough stations to compare, close enough to drive to. */
function nearZoom() {
  return wide.value ? 14 : 13.25
}

function widenArea() {
  onMap((m) => m.zoomOut(1))
}

const nextDetour = computed(() => [1, 2, 5, 10].find((km) => km > prefs.detour))

function widenDetour() {
  if (nextDetour.value) prefs.detour = nextDetour.value
}

// --- map wiring -------------------------------------------------------------------------------------

const routePoints = computed(() => {
  if (mode.value !== 'route') return []
  const points = []
  if (planner.from.value) points.push({ kind: 'from', ...planner.from.value })
  for (const stop of planner.via.value) points.push({ kind: 'via', ...stop })
  if (planner.to.value) points.push({ kind: 'to', ...planner.to.value })
  return points
})

function syncRoutes() {
  if (!map) return
  const routes = mode.value === 'route' ? planner.routes.value : []
  const active = planner.activeRoute.value
  map.setRoutes(
    routes.map((route, index) => ({
      coords: route.coords,
      active: index === planner.activeIndex.value,
      index,
    })),
    routePoints.value,
    routes.length && active
      ? { widthKm: prefs.detour * 2, lat: active.coords[active.coords.length >> 1][0] }
      : null,
  )
}

const padding = computed(() =>
  wide.value
    ? { top: 0, bottom: 0, left: 432, right: 0 }
    : { top: topHeight.value + 8, bottom: sheetMetrics.value.peek, left: 0, right: 0 },
)

function initialView() {
  const at = initialParams.get('at')?.split(',').map(Number)
  if (at?.length >= 2 && at.every(Number.isFinite))
    return { center: [at[1], at[0]], zoom: at[2] || 15 }
  return prefs.view
}

function onView(next) {
  prefs.view = {
    center: [+next.center.lng.toFixed(5), +next.center.lat.toFixed(5)],
    zoom: +next.zoom.toFixed(2),
  }
  if (mode.value === 'area') area.setView(next)
}

let pendingStation = initialParams.get('s')

async function startMap() {
  try {
    // The chunk is usually preloaded by now, so the import resolves at once: yield a frame first, or
    // MapLibre's start-up (WebGL context, workers) would run before the panel has ever painted.
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
    const { createStationMap } = await import('./map/stationMap')
    map = createStationMap(mapEl.value, {
      dark: dark.value,
      view: initialView(),
      onSelect(id) {
        if (id !== null) select(id)
        else if (selectedId.value !== null) closeDetail()
        else if (!wide.value) snap.value = 'peek'
      },
      onView,
      onGesture() {
        plannerExpanded.value = false
        // Panning the map means done typing: put the keyboard away.
        if (document.activeElement?.matches('input')) document.activeElement.blur()
      },
      onRouteSelect: (index) => planner.selectRoute(index),
      onReady() {
        performance.mark('eroga:map-ready')
        mapReady.value = true
      },
      onError() {
        mapFailed.value = true
      },
    })
    if (import.meta.env.DEV) window.__eroga = { map, area, planner }
    map.setPadding(padding.value)
    if (mode.value === 'area') area.setView(map.view())
    for (const action of mapQueue.splice(0)) action(map)
  } catch {
    mapFailed.value = true
  }
}

watch(mapReady, (ready) => {
  if (!ready) return
  map.setStations(stationFeatures.value)
  map.setMe(geo.position.value)
  map.setPlace(mode.value === 'area' ? place.value : null)
  map.setFocus([selectedId.value, hoveredId.value])
  syncRoutes()
})
watch(stationFeatures, (collection) => {
  map?.setStations(collection)
  if (collection.features.length && !performance.getEntriesByName('eroga:prices').length) {
    performance.mark('eroga:prices')
  }
})
watch([selectedId, hoveredId], ([selected, hovered]) => map?.setFocus([selected, hovered]))
watch(geo.position, (position) => map?.setMe(position))
watch([place, mode], ([next, current]) => map?.setPlace(current === 'area' ? next : null))
watch(dark, (value) => map?.setTheme(value))
watch(padding, (next) => map?.setPadding(next), { deep: true })
watch(
  [
    () => planner.routes.value,
    () => planner.activeIndex.value,
    () => prefs.detour,
    mode,
    routePoints,
  ],
  syncRoutes,
)

// New routes: show them whole. Picking an alternative keeps the camera where it is.
watch(
  () => planner.routes.value,
  (routes) => {
    plannerExpanded.value = false
    if (!routes.length) return
    const all = routes.flatMap((route) => route.coords)
    onMap((m) => m.fitBounds(boundsOf(all), { maxZoom: 14 }))
  },
)

// A shared link names a station: select it as soon as its area has loaded.
watch([() => area.stations.value, () => planner.hits.value], () => {
  if (!pendingStation || !findStation(pendingStation)) return
  const id = pendingStation
  pendingStation = null
  select(id)
})

// Keep the trip in the address bar.
watch([planner.from, planner.to, planner.via], () => {
  if (mode.value === 'route') replace({ mode: 'route', detail: selectedId.value !== null })
})

watch(
  () => [prefs.fuel, prefs.service],
  () => sheet.value?.scrollTop(),
)
watch(snap, () => {
  if (snap.value !== 'peek') plannerExpanded.value = false
})

// --- lifecycle --------------------------------------------------------------------------------------

function onKeydown(event) {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (selectedId.value !== null) closeDetail()
  else if (!wide.value && snap.value !== 'peek') snap.value = 'peek'
}

let topObserver = null
onMounted(() => {
  window.addEventListener('popstate', onPopState)
  window.addEventListener('keydown', onKeydown)
  topObserver = new ResizeObserver(() => (topHeight.value = topEl.value?.offsetHeight ?? 0))
  topObserver.observe(topEl.value)
  startMap()
  // Needed at once for a shared route or station link, otherwise once the page is idle.
  if (mode.value === 'route' || initialParams.get('s')) loadDeferred()
  else if (window.requestIdleCallback) requestIdleCallback(loadDeferred, { timeout: 4000 })
  else setTimeout(loadDeferred, 1500)

  const params = initialParams
  // Shared from another app (PWA share target): a Google Maps directions link.
  const shared = [params.get('url'), params.get('text'), params.get('title')]
    .filter(Boolean)
    .join(' ')
  if (shared) importLink(shared)
  else if (mode.value === 'route') {
    planner.via.value = params.getAll('via').map(parsePlace).filter(Boolean)
    planner.from.value = parsePlace(params.get('da') ?? '')
    planner.to.value = parsePlace(params.get('a') ?? '')
    enterRoute()
  }

  replace({ mode: mode.value, detail: false })

  // Granted before: start from where the user is. Never prompt on load.
  if (!params.get('at') && !shared && !params.get('da')) {
    navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((status) => {
        if (status.state !== 'granted') return
        return geo.locate().then((position) => {
          if (mode.value === 'area' && !place.value) onMap((m) => m.flyTo(position, nearZoom()))
          if (mode.value === 'route' && !planner.from.value)
            planner.setEndpoint('from', mePlace(position))
        })
      })
      .catch(() => {})
  }
})

onBeforeUnmount(() => {
  stopPinVerdicts()
  clearTimeout(verifyTimer)
  window.removeEventListener('popstate', onPopState)
  window.removeEventListener('keydown', onKeydown)
  wideQuery.removeEventListener('change', onWideChange)
  topObserver?.disconnect()
  map?.destroy()
})
</script>

<template>
  <div
    class="app"
    :class="[
      wide ? 'is-wide' : 'is-narrow',
      `is-${mode}`,
      { 'sheet-raised': snap !== 'peek' && !sheetHidden },
    ]"
    :style="{ '--top-h': `${topHeight}px`, '--sheet-peek': `${sheetMetrics.peek}px` }"
  >
    <div class="panel">
      <header ref="topEl" class="top">
        <h1 class="visually-hidden">Eroga, prezzi dei carburanti</h1>
        <SearchBar
          v-if="mode === 'area'"
          :place="place"
          :near="reference"
          @update:place="choosePlace"
          @locate="locateMe"
          @link="importLink"
          @route="enterRoute()"
        />
        <component
          :is="deferred.RoutePlanner"
          v-else-if="deferred"
          ref="plannerRef"
          :from="planner.from.value"
          :to="planner.to.value"
          :via="planner.via.value"
          :near="reference"
          :detour="prefs.detour"
          :collapsed="plannerCollapsed"
          :hint="wide ? '' : 'Puoi anche incollare un link di Google Maps'"
          @update:from="chooseEndpoint('from', $event)"
          @update:to="chooseEndpoint('to', $event)"
          @update:detour="prefs.detour = $event"
          @from-me="fromMe()"
          @link="importLink"
          @swap="planner.swap()"
          @exit="exitRoute"
          @expand="plannerExpanded = true"
          @clear-via="clearVia"
        />
        <FuelBar v-model:fuel="prefs.fuel" v-model:service="prefs.service" class="top-fuels" />
      </header>

      <BottomSheet
        ref="sheet"
        v-model:snap="snap"
        class="results"
        :enabled="!wide"
        :hidden="sheetHidden"
        :peek-extra="view === 'detail' ? 112 : view === 'list' || view === 'loading' ? 76 : 100"
        :label="mode === 'area' ? 'Distributori nella zona' : 'Distributori sul percorso'"
        @metrics="sheetMetrics = $event"
      >
        <template #head>
          <div
            v-if="busy"
            class="progress"
            :class="{ 'is-indeterminate': !routeProgress }"
            aria-hidden="true"
          >
            <span :style="routeProgress ? { transform: `scaleX(${routeProgress})` } : null" />
          </div>
          <template v-if="view !== 'detail'">
            <component
              :is="deferred.RouteOptions"
              v-if="deferred && mode === 'route' && planner.routes.value.length > 1"
              :routes="planner.routes.value"
              :active="planner.activeIndex.value"
              @select="planner.selectRoute"
            />
            <component
              :is="deferred.RouteStrip"
              v-if="
                deferred && mode === 'route' && planner.activeRoute.value && routeEntries.length
              "
              :entries="routeEntries"
              :length-km="planner.activeRoute.value.km"
              :tier-of="tierOf"
              :selected-id="selectedId"
              @select="select"
            />
            <div v-if="showSummary" class="summary">
              <p class="summary-count">
                <template v-if="view === 'loading' && !count">Cerco i prezzi…</template>
                <template v-else>
                  <strong>{{ count }}</strong> {{ count === 1 ? 'distributore' : 'distributori' }}
                  <span v-if="partial" class="summary-warn">
                    · in parte
                    <button type="button" class="link-button" @click="retry">riprova</button>
                  </span>
                </template>
              </p>
              <fieldset v-if="canSortByDistance && count > 1" class="sort">
                <legend class="visually-hidden">Ordina per</legend>
                <label class="sort-option">
                  <input
                    class="visually-hidden"
                    type="radio"
                    name="sort"
                    :checked="sortKey === 'price'"
                    @change="setSort('price')"
                  />
                  Prezzo
                </label>
                <label class="sort-option">
                  <input
                    class="visually-hidden"
                    type="radio"
                    name="sort"
                    :checked="sortKey !== 'price'"
                    @change="setSort(mode === 'area' ? 'distance' : 'trip')"
                  />
                  {{ mode === 'area' ? 'Distanza' : 'Km' }}
                </label>
              </fieldset>
            </div>
          </template>
        </template>

        <component
          :is="deferred.StationDetail"
          v-if="view === 'detail' && deferred"
          :station="selectedStation"
          :entry="selectedEntry"
          :fuel="prefs.fuel"
          :mode="mode"
          :trip="
            mode === 'route'
              ? { from: planner.from.value, to: planner.to.value, via: planner.via.value }
              : null
          "
          @close="closeDetail"
          @toast="showToast"
        />

        <ResultList
          v-else-if="view === 'list' || view === 'loading'"
          :entries="listEntries"
          :tier-of="tierOf"
          :mode="mode"
          :selected-id="selectedId"
          :show-served="prefs.service === 'self'"
          :loading="view === 'loading'"
          @select="select"
          @hover="hoveredId = $event"
        />

        <div v-else-if="view === 'wide'" class="note">
          <p class="note-title">
            {{
              geo.permission.value === 'denied'
                ? 'Cerca un luogo o avvicinati sulla mappa'
                : 'Avvicinati per vedere i prezzi'
            }}
          </p>
          <button
            v-if="geo.permission.value !== 'denied'"
            type="button"
            class="note-action"
            :disabled="geo.locating.value"
            @click="locateMe"
          >
            <LoaderCircle v-if="geo.locating.value" class="spin" :size="18" aria-hidden="true" />
            <LocateFixed v-else :size="18" aria-hidden="true" />
            Usa la mia posizione
          </button>
        </div>

        <div v-else-if="view === 'error'" class="note" role="alert">
          <p class="note-title">{{ errorText || 'Qualcosa è andato storto' }}</p>
          <button type="button" class="note-action" @click="retry">
            <RefreshCw :size="18" aria-hidden="true" />
            Riprova
          </button>
        </div>

        <div v-else-if="view === 'empty'" class="note">
          <template v-if="mode === 'area'">
            <p class="note-title">Nessun distributore con {{ fuelName }} in questa zona</p>
            <button v-if="canWidenArea" type="button" class="note-action" @click="widenArea">
              <ZoomOut :size="18" aria-hidden="true" />
              Allarga la zona
            </button>
          </template>
          <template v-else>
            <p class="note-title">
              Nessun distributore con {{ fuelName }} entro {{ prefs.detour }} km
            </p>
            <button v-if="prefs.detour < 10" type="button" class="note-action" @click="widenDetour">
              Cerca entro {{ nextDetour }} km
            </button>
          </template>
        </div>

        <p v-else-if="view === 'route-idle'" class="tip">
          Puoi anche incollare un link di Google Maps con il percorso.
        </p>
      </BottomSheet>
    </div>

    <div class="map-tools">
      <button
        type="button"
        class="tool"
        :aria-label="dark ? 'Tema chiaro' : 'Tema scuro'"
        :title="dark ? 'Tema chiaro' : 'Tema scuro'"
        @click="toggleTheme"
      >
        <Sun v-if="dark" :size="20" />
        <Moon v-else :size="20" />
      </button>
      <button
        type="button"
        class="tool"
        :class="{ 'is-active': geo.position.value }"
        aria-label="Vai alla mia posizione"
        title="La mia posizione"
        :disabled="geo.locating.value"
        @click="locateMe"
      >
        <LoaderCircle v-if="geo.locating.value" class="spin" :size="20" />
        <LocateFixed v-else :size="20" />
      </button>
    </div>

    <!-- After the panel in the DOM so Tab reaches search and results before the map canvas. -->
    <div ref="mapEl" class="map" role="region" aria-label="Mappa dei distributori" />
    <p v-if="mapFailed" class="map-failed">La mappa non si è caricata. Ricarica la pagina.</p>

    <div class="toast-region" role="status" aria-live="polite">
      <p v-if="toast.text" class="toast">
        <LoaderCircle v-if="toast.busy" class="spin" :size="16" aria-hidden="true" />
        {{ toast.text }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.app {
  position: relative;
  height: 100%;
  overflow: hidden;
  isolation: isolate;
}

.map {
  position: absolute;
  inset: 0;
  z-index: 0;
  background: var(--ground);
}

.map-failed {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  padding: 24px;
  text-align: center;
  color: var(--text-2);
}

/* --- panel: side column on wide screens, floating bar + sheet on phones ------------------------- */

.is-wide .panel {
  position: absolute;
  top: 12px;
  left: 12px;
  bottom: 12px;
  z-index: 2;
  width: var(--panel-width);
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-float);
  overflow: hidden;
}

.is-wide .top {
  flex: none;
  display: grid;
  gap: 12px;
  padding: 12px 12px 10px;
  position: relative;
  z-index: 3;
}

.is-wide .top :deep(.bar),
.is-wide .top :deep(.planner) {
  box-shadow: none;
  background: var(--surface-2);
}

.is-wide .top :deep(.bar:focus-within) {
  box-shadow: 0 0 0 2px var(--accent);
  background: var(--surface);
}

/* On the grey card of the side panel the two route fields are white boxes. */
.is-wide .top :deep(.planner-fields > .place) {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--line);
}

.is-wide .top :deep(.planner-fields > .place:focus-within) {
  box-shadow: 0 0 0 2px var(--accent);
}

.is-wide .results {
  flex: 1;
  min-height: 0;
  border-top: 1px solid var(--line);
}

.is-narrow .panel {
  display: contents;
}

.is-narrow .top {
  position: absolute;
  z-index: 3;
  top: 0;
  left: 0;
  right: 0;
  display: grid;
  gap: 8px;
  padding: max(8px, env(safe-area-inset-top)) 8px 0;
  pointer-events: none;
}

.is-narrow .top > * {
  pointer-events: auto;
}

/* Floating over the map: a tight shadow, the scroller would clip a soft one. */
.is-narrow .top-fuels :deep(.chip),
.is-narrow .top-fuels :deep(.service) {
  box-shadow:
    0 0 0 1px rgb(16 24 32 / 0.06),
    0 1px 3px rgb(16 24 32 / 0.2);
}

.is-narrow .top-fuels :deep(.chip:has(:checked)) {
  box-shadow: 0 1px 3px rgb(16 24 32 / 0.3);
}

.is-narrow .top-fuels :deep(.service) {
  background: var(--surface);
}

.is-narrow .top-fuels :deep(.service-option:has(:checked)) {
  background: var(--ink);
  color: var(--ink-text);
}

.is-narrow .results {
  position: absolute;
  z-index: 2;
  left: 0;
  right: 0;
  bottom: 0;
  top: calc(var(--top-h) + 12px);
  padding-bottom: env(safe-area-inset-bottom);
}

/* --- results head --------------------------------------------------------------------------------- */

.progress {
  position: absolute;
  left: 0;
  right: 0;
  height: 3px;
  overflow: hidden;
  z-index: 1;
}

.is-narrow .progress {
  top: 0;
  left: 24px;
  right: 24px;
  border-radius: 2px;
}

.progress span {
  display: block;
  height: 100%;
  background: var(--accent);
  transform-origin: left;
  transition: transform 0.3s var(--ease-out);
}

.progress.is-indeterminate span {
  width: 40%;
  animation: indeterminate 1.1s ease-in-out infinite;
}

@keyframes indeterminate {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(260%);
  }
}

:deep(.sheet-head) {
  position: relative;
}

.is-wide :deep(.sheet-head) {
  padding-top: 12px;
}

.summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  padding: 0 16px 6px 20px;
}

.summary-count {
  margin: 0;
  font-size: 14px;
  color: var(--text-2);
}

.summary-count strong {
  font-family: var(--font-numeric);
  font-weight: 700;
  font-size: 17px;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.summary-warn {
  color: var(--warn-text);
}

.link-button {
  color: var(--accent-text);
  text-decoration: underline;
  text-underline-offset: 0.18em;
}

.sort {
  flex: none;
  display: flex;
  margin: 0;
  padding: 3px;
  border: 0;
  border-radius: 999px;
  background: var(--surface-2);
}

.sort-option {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 13.5px;
  color: var(--text-2);
  cursor: pointer;
  transition:
    background-color 0.14s var(--ease-out),
    color 0.14s var(--ease-out);
}

@media (hover: hover) {
  .sort-option:hover {
    color: var(--text);
  }
}

.sort-option:has(:checked) {
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 1px 2px rgb(16 24 32 / 0.16);
}

.sort-option:has(:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

[data-theme='dark'] .sort-option:has(:checked) {
  background: var(--surface-3);
}

/* --- notes ---------------------------------------------------------------------------------------- */

.note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  padding: 8px 20px 24px;
}

.note-title {
  margin: 0;
  flex: 1 1 200px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 17px;
  line-height: 1.25;
}

.note-action {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 16px;
  border-radius: 999px;
  font-family: var(--font-numeric);
  font-weight: 600;
  font-size: 15px;
  color: var(--accent-ink);
  background: var(--accent);
}

.note-action:disabled {
  opacity: 0.7;
}

.tip {
  margin: 0;
  padding: 16px 24px;
  font-size: 14px;
  color: var(--text-3);
}

/* --- map tools -------------------------------------------------------------------------------------- */

.map-tools {
  position: absolute;
  z-index: 1;
  display: grid;
  gap: 8px;
  transition:
    opacity 0.2s var(--ease-out),
    transform 0.42s var(--ease-out);
}

.is-wide .map-tools {
  top: 12px;
  right: 12px;
}

.is-narrow .map-tools {
  right: 10px;
  bottom: calc(var(--sheet-peek) + 12px);
}

.is-narrow.sheet-raised .map-tools {
  opacity: 0;
  pointer-events: none;
}

.tool {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-m);
  background: var(--surface);
  color: var(--text-2);
  box-shadow: var(--shadow-float);
  transition:
    color 0.14s var(--ease-out),
    scale 0.12s var(--ease-out);
}

@media (hover: hover) {
  .tool:hover {
    color: var(--text);
  }
}

.tool:active {
  scale: 0.94;
}

.tool.is-active {
  color: var(--accent-text);
}

/* MapLibre's own controls follow the sheet on phones. */
.is-narrow :deep(.maplibregl-ctrl-bottom-right),
.is-narrow :deep(.maplibregl-ctrl-bottom-left) {
  bottom: var(--sheet-peek);
}

.is-narrow :deep(.maplibregl-ctrl-group) {
  display: none;
}

/* The right edge belongs to the map tools on phones; attribution moves left. */
.is-narrow :deep(.maplibregl-ctrl-bottom-right) {
  right: auto;
  left: 0;
}

/* --- toast ---------------------------------------------------------------------------------------- */

.toast-region {
  position: absolute;
  z-index: 10;
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: calc(100% - 32px);
  pointer-events: none;
}

.is-wide .toast-region {
  bottom: 24px;
  margin-left: calc(var(--panel-width) / 2 + 6px);
}

.is-narrow .toast-region {
  bottom: calc(var(--sheet-peek) + 16px);
}

.toast {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 16px;
  border-radius: 999px;
  font-size: 14px;
  color: var(--ink-text);
  background: var(--ink);
  box-shadow: var(--shadow-float);
  animation: toast-in 0.24s var(--ease-out);
}

@keyframes toast-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
