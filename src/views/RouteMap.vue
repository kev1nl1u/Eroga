<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet.markercluster'
import stationMarkerIconUrl from '../assets/marker-pin.svg'
import ThemeToggle from '../components/common/ThemeToggle.vue'
import MapsDirectionsButton from '../components/common/MapsDirectionsButton.vue'
import FuelQuickToggle from '../components/common/FuelQuickToggle.vue'
import { useQuickFuel } from '../composables/useQuickFuel'
import { fetchRoutesWithTollInfo } from '../utils/valhalla'
import {
  extractUrl,
  isCoordinate,
  isGoogleMapsLink,
  needsResolution,
  parseCoordinate,
  parseGoogleMapsDirections,
} from '../utils/googleMapsLink'

const API_URL = '/ospzApi/search/zone'
const MOBILE_BREAKPOINT = 960

const mapElement = ref(null)
const filtersPanelElement = ref(null)
const resultsPanelElement = ref(null)
const map = ref(null)
const clusterLayer = ref(null)
const searchLayer = ref(null)
const lightTileLayer = ref(null)
const darkTileLayer = ref(null)
const activeTileLayer = ref(null)
const mapResizeObserver = ref(null)
const resizeRafId = ref(null)
const resizeTimeoutId = ref(null)
const lastMapSize = ref({ width: 0, height: 0 })

const mobileFiltersOpen = ref(false)
const mobileResultsOpen = ref(false)
const mobileFiltersDragOffset = ref(null)
const mobileResultsDragOffset = ref(null)
const activePanelDrag = ref({ panel: null, startY: 0, baseOffset: 0, moved: false })
let viewportMediaQuery = null
let ignorePanelToggleUntil = { filters: 0, results: 0 }

function getInitialThemePreference() {
  if (typeof window === 'undefined') return false
  const savedTheme = window.localStorage.getItem('theme')
  if (savedTheme === 'dark') return true
  if (savedTheme === 'light') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}
const isDarkTheme = ref(getInitialThemePreference())

const loading = ref(false)
const routeLoading = ref(false)
const stationsProgress = ref({ done: 0, total: 0 })
let stationLoadToken = 0
const errorMessage = ref('')
const isMobileViewport = ref(false)
const stations = ref([])
const markerByStationId = new Map()

function priceColor(price, minPrice, maxPrice) {
  if (!Number.isFinite(price) || minPrice >= maxPrice) return '#1d6f56'
  const t = Math.max(0, Math.min(1, (price - minPrice) / (maxPrice - minPrice)))
  let r, g, b
  if (t < 0.5) {
    const u = t * 2
    r = Math.round(34 + 200 * u)
    g = Math.round(197 - 18 * u)
    b = Math.round(94 - 86 * u)
  } else {
    const u = (t - 0.5) * 2
    r = Math.round(234 + 5 * u)
    g = Math.round(179 - 111 * u)
    b = Math.round(8 + 60 * u)
  }
  return `rgb(${r},${g},${b})`
}

function coloredMarkerIcon(color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="40" viewBox="0 0 28 40"><path d="M14 0C6.27 0 0 6.27 0 14c0 7.73 14 26 14 26S28 21.73 28 14C28 6.27 21.73 0 14 0z" fill="${color}" stroke="rgba(0,0,0,0.28)" stroke-width="1.5"/><circle cx="14" cy="13" r="5" fill="white" opacity="0.88"/></svg>`
  return L.divIcon({
    html: svg,
    className: '',
    iconSize: [28, 40],
    iconAnchor: [14, 40],
    popupAnchor: [0, -38],
    tooltipAnchor: [0, -32],
  })
}

const routeStartLabel = ref('')
const routeEndLabel = ref('')
const routeStart = ref(null)
const routeEnd = ref(null)
const routeWaypoints = ref([])
const preferTollFreeRoute = ref(false)
const linkImportOpen = ref(false)
const linkImportValue = ref('')
const importingLink = ref(false)
const routeOptions = ref([])
const activeRouteIndex = ref(0)
const routeCoordinates = computed(
  () => routeOptions.value[activeRouteIndex.value]?.coordinates ?? [],
)
const shortestRouteIndex = computed(() => {
  let best = -1
  routeOptions.value.forEach((option, index) => {
    if (best === -1 || option.distanceKm < routeOptions.value[best].distanceKm) best = index
  })
  return best
})
const routeRadius = ref(1)
const MIN_RADIUS_KM = 1
const MAX_RADIUS_KM = 10

const selectedFuel = ref('')
const fuelMode = ref('all')
const maxPrice = ref('')
const resultsSort = ref('lowest-price')
const showResultsAdvanced = ref(false)

const selectedFuelSortLabel = computed(() => {
  const name = String(selectedFuel.value ?? '')
    .trim()
    .toLowerCase()
  return name ? `Prezzo ${name}` : 'Prezzo carburante selezionato'
})

const locatingStart = ref(false)

const citySuggestions = ref([])
const citySuggestionLoading = ref(false)
const activeInput = ref(null)
let citySearchTimer = null
let blurTimer = null
let cityAbortController = null

function normalizedRadius(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return MIN_RADIUS_KM
  return Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, parsed))
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

function formatPrice(price) {
  return Number(price).toLocaleString('it-IT', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })
}

function formatDistance(km) {
  return `${km >= 10 ? Math.round(km) : km.toFixed(1)} km`
}

const mobileFiltersPanelStyle = computed(() => {
  if (!isMobileViewport.value || mobileFiltersDragOffset.value === null) return null
  return { transform: `translateY(${mobileFiltersDragOffset.value}px)` }
})

const mobileResultsPanelStyle = computed(() => {
  if (!isMobileViewport.value || mobileResultsDragOffset.value === null) return null
  return { transform: `translateY(${mobileResultsDragOffset.value}px)` }
})

const forceFiltersMinimization = computed(() => isMobileViewport.value && mobileResultsOpen.value)
const forceResultsMinimization = computed(() => isMobileViewport.value && mobileFiltersOpen.value)

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function filtersClosedOffset() {
  const drawer = filtersPanelElement.value
  if (!drawer) return 0
  const grip = drawer.querySelector('.panel-grip-drawer')
  return -(drawer.offsetHeight - (grip ? grip.offsetHeight : 22))
}

function resultsClosedOffset() {
  return Math.max(0, (resultsPanelElement.value?.offsetHeight ?? 0) - 60)
}

function syncViewportMode() {
  const nextIsMobile = viewportMediaQuery
    ? viewportMediaQuery.matches
    : window.innerWidth <= MOBILE_BREAKPOINT
  isMobileViewport.value = nextIsMobile
  mobileFiltersOpen.value = !nextIsMobile
  mobileResultsOpen.value = !nextIsMobile
  mobileFiltersDragOffset.value = null
  mobileResultsDragOffset.value = null
  scheduleMapInvalidate()
}

function startMobileSwipe(panel, event) {
  if (!isMobileViewport.value) return
  const touch = event.touches?.[0]
  if (!touch) return
  const baseOffset =
    panel === 'filters'
      ? mobileFiltersOpen.value
        ? 0
        : filtersClosedOffset()
      : mobileResultsOpen.value
        ? 0
        : resultsClosedOffset()
  activePanelDrag.value = { panel, startY: touch.clientY, baseOffset, moved: false }
  if (panel === 'filters') mobileFiltersDragOffset.value = baseOffset
  else mobileResultsDragOffset.value = baseOffset
}

function moveMobileSwipe(panel, event) {
  const touch = event.touches?.[0]
  if (!touch) return
  const dragState = activePanelDrag.value
  if (!dragState.panel || dragState.panel !== panel) return
  const deltaY = touch.clientY - dragState.startY
  activePanelDrag.value = { ...dragState, moved: dragState.moved || Math.abs(deltaY) > 2 }
  if (panel === 'filters') {
    mobileFiltersDragOffset.value = clamp(dragState.baseOffset + deltaY, filtersClosedOffset(), 15)
  } else {
    mobileResultsDragOffset.value = clamp(dragState.baseOffset + deltaY, -15, resultsClosedOffset())
  }
}

function endMobileSwipe(panel) {
  const dragState = activePanelDrag.value
  if (!dragState.panel || dragState.panel !== panel) return
  if (panel === 'filters') {
    mobileFiltersOpen.value =
      (mobileFiltersDragOffset.value ?? dragState.baseOffset) > filtersClosedOffset() / 2
    mobileFiltersDragOffset.value = null
    if (mobileFiltersOpen.value) {
      mobileResultsOpen.value = false
      mobileResultsDragOffset.value = null
    }
  } else {
    mobileResultsOpen.value =
      (mobileResultsDragOffset.value ?? dragState.baseOffset) < resultsClosedOffset() / 2
    mobileResultsDragOffset.value = null
    if (mobileResultsOpen.value) {
      mobileFiltersOpen.value = false
      mobileFiltersDragOffset.value = null
    }
  }
  if (dragState.moved)
    ignorePanelToggleUntil = { ...ignorePanelToggleUntil, [panel]: Date.now() + 250 }
  activePanelDrag.value = { panel: null, startY: 0, baseOffset: 0, moved: false }
}

function toggleMobilePanel(panel) {
  if (Date.now() < (ignorePanelToggleUntil[panel] ?? 0)) return
  if (panel === 'filters') {
    mobileFiltersOpen.value = !mobileFiltersOpen.value
    mobileFiltersDragOffset.value = null
    if (mobileFiltersOpen.value) {
      mobileResultsOpen.value = false
      mobileResultsDragOffset.value = null
    }
  } else {
    mobileResultsOpen.value = !mobileResultsOpen.value
    mobileResultsDragOffset.value = null
    if (mobileResultsOpen.value) {
      mobileFiltersOpen.value = false
      mobileFiltersDragOffset.value = null
    }
  }
}

function scheduleMapInvalidate() {
  if (!map.value || !mapElement.value) return
  const w = mapElement.value.clientWidth,
    h = mapElement.value.clientHeight
  if (w === lastMapSize.value.width && h === lastMapSize.value.height) return
  lastMapSize.value = { width: w, height: h }
  if (resizeRafId.value !== null) cancelAnimationFrame(resizeRafId.value)
  resizeRafId.value = requestAnimationFrame(() =>
    map.value?.invalidateSize({ pan: false, animate: false }),
  )
  if (resizeTimeoutId.value !== null) clearTimeout(resizeTimeoutId.value)
  resizeTimeoutId.value = setTimeout(
    () => map.value?.invalidateSize({ pan: false, animate: false }),
    120,
  )
}

async function fetchCitySuggestions(searchText) {
  const trimmedText = searchText?.trim()
  if (!trimmedText || trimmedText.length < 2) {
    citySuggestions.value = []
    return
  }
  citySuggestionLoading.value = true
  if (cityAbortController) cityAbortController.abort()
  cityAbortController = new AbortController()
  try {
    const params = new URLSearchParams({
      format: 'jsonv2',
      limit: '8',
      countrycodes: 'it',
      addressdetails: '1',
      city: trimmedText,
    })
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      signal: cityAbortController.signal,
    })
    const data = await res.json()
    citySuggestions.value = data
      .map((item) => ({
        key: item.place_id,
        label: item.display_name,
        lat: Number(item.lat),
        lng: Number(item.lon),
      }))
      .filter((i) => Number.isFinite(i.lat))
  } catch (err) {
    if (err?.name !== 'AbortError') citySuggestions.value = []
  } finally {
    citySuggestionLoading.value = false
  }
}

function onInputFocus(target) {
  clearTimeout(blurTimer)
  activeInput.value = target
}

function onInputBlur() {
  blurTimer = setTimeout(() => {
    activeInput.value = null
    citySuggestions.value = []
  }, 150)
}

function onRouteInput(text) {
  clearTimeout(citySearchTimer)
  citySearchTimer = setTimeout(() => fetchCitySuggestions(text), 350)
}

function selectSuggestion(city) {
  // Le tappe importate valgono solo per la coppia partenza/destinazione originale.
  routeWaypoints.value = []
  preferTollFreeRoute.value = false
  if (activeInput.value === 'start') {
    routeStart.value = { lat: city.lat, lng: city.lng }
    routeStartLabel.value = city.label
  } else {
    routeEnd.value = { lat: city.lat, lng: city.lng }
    routeEndLabel.value = city.label
  }
  citySuggestions.value = []
  activeInput.value = null
}

async function reverseGeocodeLabel(lat, lng) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    lat: String(lat),
    lon: String(lng),
    zoom: '14',
    addressdetails: '1',
  })
  const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`)
  const data = await res.json()
  const address = data?.address ?? {}
  const place = address.city ?? address.town ?? address.village ?? address.municipality
  const region = address.county ?? address.state
  if (place) return region ? `${place}, ${region}` : place
  return data?.display_name ?? ''
}

function useCurrentPositionAsStart() {
  if (!navigator.geolocation) {
    errorMessage.value = 'Geolocalizzazione non supportata dal browser'
    return
  }

  locatingStart.value = true
  errorMessage.value = ''
  clearTimeout(citySearchTimer)
  citySuggestions.value = []

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const lat = position.coords.latitude
      const lng = position.coords.longitude
      routeWaypoints.value = []
      preferTollFreeRoute.value = false
      routeStart.value = { lat, lng }
      routeStartLabel.value = 'Posizione attuale'
      activeInput.value = null

      try {
        const label = await reverseGeocodeLabel(lat, lng)
        if (label && routeStart.value?.lat === lat && routeStart.value?.lng === lng) {
          routeStartLabel.value = `Posizione attuale — ${label}`
        }
      } catch {
        // keep the generic label when reverse geocoding fails
      } finally {
        locatingStart.value = false
      }
    },
    () => {
      locatingStart.value = false
      errorMessage.value = 'Permesso geolocalizzazione negato'
    },
    { enableHighAccuracy: true, timeout: 10000 },
  )
}

const ROUTE_ALTERNATIVES = 2

function routePoints() {
  return [routeStart.value, ...routeWaypoints.value, routeEnd.value]
}

// Fallback: OSRM non conosce i pedaggi, ma resta valido se Valhalla è giù.
async function fetchOsrmRoutes(points) {
  const path = points.map((point) => `${point.lng},${point.lat}`).join(';')
  // OSRM ignora `alternatives` quando ci sono tappe intermedie: in quel caso il
  // percorso è già vincolato dai waypoint importati.
  const alternatives = points.length > 2 ? 'false' : String(ROUTE_ALTERNATIVES + 1)
  const res = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${path}?overview=full&geometries=geojson&alternatives=${alternatives}`,
  )
  const data = await res.json()
  if (data.code !== 'Ok' || !data.routes?.length)
    throw new Error('Impossibile calcolare il percorso su strada.')

  return data.routes.map((route) => ({
    coordinates: route.geometry.coordinates.map((c) => [c[1], c[0]]),
    distanceKm: route.distance / 1000,
    durationMin: route.duration / 60,
    hasToll: null,
  }))
}

async function fetchRouteAlternatives() {
  const points = routePoints()
  let routes
  try {
    routes = await fetchRoutesWithTollInfo(points, {
      alternates: points.length > 2 ? 0 : ROUTE_ALTERNATIVES,
    })
  } catch {
    routes = await fetchOsrmRoutes(points)
  }

  return routes.map((route, index) => ({ id: index, stations: null, ...route }))
}

// Lazy: i distributori vengono scaricati solo per il percorso attivo e restano
// in cache sull'opzione, così cambiare percorso una seconda volta è immediato.
async function loadStationsForActiveRoute() {
  const option = routeOptions.value[activeRouteIndex.value]
  if (!option) return

  // Token: se l'utente cambia percorso a metà scaricamento, il loop vecchio esce
  // senza sovrascrivere i risultati del nuovo.
  stationLoadToken += 1
  const token = stationLoadToken

  if (option.stations) {
    stations.value = option.stations.slice()
    stationsProgress.value = { done: 0, total: 0 }
    loading.value = false
    return
  }

  loading.value = true
  const coordinates = option.coordinates
  const safeRadius = normalizedRadius(routeRadius.value)
  const samplingStep = Math.max(0.3, safeRadius)
  // Raggio API più grande per coprire le stazioni al bordo del corridoio tra due sample point.
  // Worst case: stazione a safeRadius dalla route tra due campioni distanti samplingStep →
  // distanza dal campione più vicino = sqrt((step/2)² + radius²). Aggiungiamo 0.15km di margine.
  const apiRadius = Math.sqrt((samplingStep / 2) ** 2 + safeRadius ** 2) + 0.15

  const sampledPoints = []
  let lastPoint = coordinates[0]
  sampledPoints.push({ lat: lastPoint[0], lng: lastPoint[1] })
  for (let i = 1; i < coordinates.length; i++) {
    const pt = coordinates[i]
    if (distanceKm(lastPoint[0], lastPoint[1], pt[0], pt[1]) >= samplingStep) {
      sampledPoints.push({ lat: pt[0], lng: pt[1] })
      lastPoint = pt
    }
  }
  const lastCoord = coordinates.at(-1)
  const lastSampled = sampledPoints.at(-1)
  if (distanceKm(lastSampled.lat, lastSampled.lng, lastCoord[0], lastCoord[1]) > 0.05) {
    sampledPoints.push({ lat: lastCoord[0], lng: lastCoord[1] })
  }

  // Sub-campionamento a 100m per post-filtro preciso
  const filterRoute = [coordinates[0]]
  let lastFP = coordinates[0]
  for (const pt of coordinates.slice(1)) {
    if (distanceKm(lastFP[0], lastFP[1], pt[0], pt[1]) >= 0.1) {
      filterRoute.push(pt)
      lastFP = pt
    }
  }
  filterRoute.push(coordinates.at(-1))

  // Chiamate singole (una per punto) con concorrenza massima 25, retry su fallimento
  async function fetchZone(pt, retries = 3) {
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const r = await fetch(API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ points: [pt], radius: apiRadius }),
        })
        if (r.ok) return r.json()
      } catch {}
    }
    return null
  }

  // Post-filtro: distanza reale dalla polilinea con safeRadius esatto.
  // cosLat calcolato per-punto per accuratezza su percorsi lunghi.
  const tol2 = safeRadius * safeRadius
  function nearRoute(lat, lng) {
    for (const [rlat, rlng] of filterRoute) {
      const cosLatPt = Math.cos((rlat * Math.PI) / 180)
      const dlat = (lat - rlat) * 111
      const dlng = (lng - rlng) * 111 * cosLatPt
      if (dlat * dlat + dlng * dlng <= tol2) return true
    }
    return false
  }

  const seenIds = new Set()
  const found = []
  const CONCURRENCY = 25
  stations.value = []
  stationsProgress.value = { done: 0, total: sampledPoints.length }

  try {
    for (let i = 0; i < sampledPoints.length; i += CONCURRENCY) {
      const batch = sampledPoints.slice(i, i + CONCURRENCY)
      const results = await Promise.all(batch.map((pt) => fetchZone(pt)))
      if (token !== stationLoadToken) return

      // Filtriamo solo le stazioni nuove del batch e le pubblichiamo subito:
      // i marker compaiono progressivamente mentre il resto scarica.
      const accepted = []
      results.forEach((payload) => {
        if (!payload?.success) return
        payload.results?.forEach((st) => {
          if (seenIds.has(st.id)) return
          seenIds.add(st.id)
          if (!st.location?.lat || !st.location?.lng) return
          if (!nearRoute(st.location.lat, st.location.lng)) return
          accepted.push(st)
        })
      })

      if (accepted.length) {
        found.push(...accepted)
        stations.value = found.slice()
      }
      stationsProgress.value = {
        done: Math.min(i + CONCURRENCY, sampledPoints.length),
        total: sampledPoints.length,
      }
    }

    option.stations = found
    stations.value = found.slice()
    if (!found.length) errorMessage.value = 'Nessun distributore trovato lungo il percorso.'
  } finally {
    if (token === stationLoadToken) {
      loading.value = false
      stationsProgress.value = { done: 0, total: 0 }
    }
  }
}

const stationsLoading = computed(() => stationsProgress.value.total > 0)
const stationsPercent = computed(() => {
  const { done, total } = stationsProgress.value
  if (!total) return 0
  return Math.min(100, Math.round((done / total) * 100))
})

function fitActiveRoute() {
  if (!routeCoordinates.value.length) return
  map.value?.fitBounds(L.polyline(routeCoordinates.value).getBounds(), { padding: [40, 40] })
}

async function geocodeStop(query) {
  if (isCoordinate(query)) {
    const { lat, lng } = parseCoordinate(query)
    return { lat, lng, label: query }
  }

  const params = new URLSearchParams({
    format: 'jsonv2',
    limit: '1',
    countrycodes: 'it',
    q: query,
  })
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`)
  const data = await res.json()
  const hit = data?.[0]
  if (!hit) throw new Error(`Tappa non trovata: ${query}`)
  return { lat: Number(hit.lat), lng: Number(hit.lon), label: query }
}

/**
 * Importa un percorso da un link Google Maps: ne estrae le tappe (partenza,
 * eventuali soste, destinazione) e ricalcola il tragitto con OSRM passando per
 * gli stessi punti. La polilinea esatta scelta da Google non è pubblica, ma con
 * le stesse tappe il percorso coincide nella grande maggioranza dei casi.
 */
async function importGoogleMapsLink() {
  const raw = extractUrl(linkImportValue.value) || linkImportValue.value.trim()
  if (!raw) return

  importingLink.value = true
  errorMessage.value = ''
  try {
    if (!isGoogleMapsLink(raw)) throw new Error('Incolla un link di Google Maps.')

    let url = raw
    if (needsResolution(raw)) {
      const res = await fetch(`/api/resolve-link?url=${encodeURIComponent(raw)}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error ?? 'Impossibile aprire il link abbreviato.')
      url = data.url
    }

    const { stops, preferences } = parseGoogleMapsDirections(url)
    preferTollFreeRoute.value = preferences.avoidTolls

    const resolved = []
    for (const stop of stops) {
      resolved.push(await geocodeStop(stop))
      // Nominatim: max ~1 richiesta al secondo per client.
      if (stop !== stops.at(-1)) await new Promise((done) => setTimeout(done, 350))
    }

    const start = resolved[0]
    const end = resolved.at(-1)
    routeWaypoints.value = resolved
      .slice(1, -1)
      .map((stop) => ({ lat: stop.lat, lng: stop.lng, label: stop.label }))
    routeStartLabel.value = start.label
    routeEndLabel.value = end.label
    routeStart.value = { lat: start.lat, lng: start.lng }
    routeEnd.value = { lat: end.lat, lng: end.lng }
    linkImportOpen.value = false
    linkImportValue.value = ''
  } catch (err) {
    errorMessage.value = err.message
  } finally {
    importingLink.value = false
  }
}

async function calculateRouteAndFetch() {
  if (!routeStart.value || !routeEnd.value) {
    errorMessage.value = 'Seleziona sia partenza che destinazione.'
    return
  }
  loading.value = true
  routeLoading.value = true
  errorMessage.value = ''
  stations.value = []
  routeOptions.value = []
  activeRouteIndex.value = 0
  if (isMobileViewport.value) {
    mobileFiltersOpen.value = false
    mobileFiltersDragOffset.value = null
  }

  try {
    routeOptions.value = await fetchRouteAlternatives()
    routeLoading.value = false

    // Il link importato indicava un percorso senza pedaggi: selezioniamo quello
    // corrispondente, se il router ne ha trovato uno.
    if (preferTollFreeRoute.value) {
      const tollFreeIndex = routeOptions.value.findIndex((option) => option.hasToll === false)
      if (tollFreeIndex > -1) activeRouteIndex.value = tollFreeIndex
    }
    updateSearchOverlay()
    fitActiveRoute()
    await loadStationsForActiveRoute()
    applyMarkers()
    if (isMobileViewport.value && stations.value.length) mobileResultsOpen.value = true
  } catch (err) {
    errorMessage.value = err.message
    loading.value = false
    if (isMobileViewport.value) mobileFiltersOpen.value = true
  } finally {
    routeLoading.value = false
  }
}

async function selectRoute(index) {
  if (index === activeRouteIndex.value || !routeOptions.value[index]) return
  activeRouteIndex.value = index
  errorMessage.value = ''
  updateSearchOverlay()
  fitActiveRoute()

  try {
    await loadStationsForActiveRoute()
    applyMarkers()
  } catch (err) {
    errorMessage.value = err.message
    loading.value = false
  }
}

function updateSearchOverlay() {
  if (!searchLayer.value) return
  searchLayer.value.clearLayers()
  if (!routeCoordinates.value.length) return
  const strokeColor = isDarkTheme.value ? '#81c784' : '#1d6f56'
  const altColor = isDarkTheme.value ? '#7d8b86' : '#9aa5a1'

  // Alternative sotto, cliccabili; il percorso attivo viene aggiunto per ultimo
  // così resta sopra le altre polilinee.
  routeOptions.value.forEach((option, index) => {
    if (index === activeRouteIndex.value) return
    const line = L.polyline(option.coordinates, {
      color: altColor,
      weight: 5,
      opacity: 0.8,
    })
    line.bindTooltip(formatDistance(option.distanceKm), { sticky: true })
    line.on('click', (event) => {
      L.DomEvent.stopPropagation(event)
      selectRoute(index)
    })
    searchLayer.value.addLayer(line)
  })

  searchLayer.value.addLayer(
    L.polyline(routeCoordinates.value, {
      color: strokeColor,
      weight: 6,
      opacity: 0.6,
      dashArray: '10 10',
    }),
  )
  searchLayer.value.addLayer(
    L.circleMarker(routeCoordinates.value[0], {
      radius: 6,
      color: '#111',
      fillColor: '#fff',
      fillOpacity: 1,
      weight: 3,
    }),
  )
  routeWaypoints.value.forEach((waypoint) => {
    searchLayer.value.addLayer(
      L.circleMarker([waypoint.lat, waypoint.lng], {
        radius: 5,
        color: '#111',
        fillColor: strokeColor,
        fillOpacity: 1,
        weight: 2,
      }).bindTooltip(waypoint.label),
    )
  })

  searchLayer.value.addLayer(
    L.circleMarker(routeCoordinates.value.at(-1), {
      radius: 6,
      color: '#111',
      fillColor: strokeColor,
      fillOpacity: 1,
      weight: 3,
    }),
  )
}

function fuelMatchesMode(fuel) {
  if (fuelMode.value === 'self') return !!fuel.isSelf
  if (fuelMode.value === 'servito') return !fuel.isSelf
  return true
}

const filteredStations = computed(() => {
  const max = Number(maxPrice.value)
  const hasMax = Number.isFinite(max) && max > 0
  return stations.value.filter((station) =>
    (station.fuels ?? []).some((fuel) => {
      if (selectedFuel.value && fuel.name !== selectedFuel.value) return false
      if (!fuelMatchesMode(fuel)) return false
      if (hasMax && Number(fuel.price) > max) return false
      return true
    }),
  )
})

const resultItems = computed(() => {
  return filteredStations.value
    .map((station) => {
      const fuelOverviewMap = new Map()
      for (const fuel of station.fuels ?? []) {
        if (!fuelMatchesMode(fuel)) continue
        const p = Number(fuel.price)
        if (!Number.isFinite(p)) continue
        const prev = fuelOverviewMap.get(fuel.name)
        if (!Number.isFinite(prev) || p < prev) fuelOverviewMap.set(fuel.name, p)
      }
      const fuelOverview = [...fuelOverviewMap.entries()]
        .map(([name, price]) => ({ name, price }))
        .sort((a, b) => a.name.localeCompare(b.name, 'it'))

      const allPrices = (station.fuels ?? [])
        .filter((f) => fuelMatchesMode(f))
        .map((f) => Number(f.price))
        .filter((p) => Number.isFinite(p))

      const selectedFuelPrices = (station.fuels ?? [])
        .filter((f) => fuelMatchesMode(f) && (!selectedFuel.value || f.name === selectedFuel.value))
        .map((f) => Number(f.price))
        .filter((p) => Number.isFinite(p))

      return {
        id: station.id,
        name: station.name ?? 'Distributore',
        brand: station.brand ?? 'n/d',
        location: station.location,
        fuelOverview,
        lowestPrice: allPrices.length ? Math.min(...allPrices) : Infinity,
        selectedFuelPrice: selectedFuelPrices.length ? Math.min(...selectedFuelPrices) : Infinity,
      }
    })
    .sort((a, b) => {
      if (resultsSort.value === 'fuel-price') {
        if (a.selectedFuelPrice !== b.selectedFuelPrice)
          return a.selectedFuelPrice - b.selectedFuelPrice
      }
      return a.lowestPrice - b.lowestPrice
    })
})

const uniqueFuelNames = computed(() => {
  const names = new Set()
  stations.value.forEach((s) => (s.fuels ?? []).forEach((f) => names.add(f.name)))
  return [...names].sort()
})

const { activeQuickFuel, showQuickFuel, cycleQuickFuel } = useQuickFuel({
  selectedFuel,
  uniqueFuelNames,
  stations,
  fuelMatchesMode,
})

function applyMarkers() {
  if (!clusterLayer.value) return
  clusterLayer.value.clearLayers()
  markerByStationId.clear()

  let minPrice = 0,
    maxPrice = 0
  if (selectedFuel.value) {
    const stationPrices = filteredStations.value
      .map((station) => {
        const ps = (station.fuels ?? [])
          .filter((f) => fuelMatchesMode(f) && f.name === selectedFuel.value)
          .map((f) => Number(f.price))
          .filter((p) => Number.isFinite(p))
        return ps.length ? Math.min(...ps) : null
      })
      .filter((p) => p !== null)
    minPrice = stationPrices.length ? Math.min(...stationPrices) : 0
    maxPrice = stationPrices.length ? Math.max(...stationPrices) : 0
  }

  for (const station of filteredStations.value) {
    if (!station.location?.lat || !station.location?.lng) continue

    let color = '#1d6f56'
    if (selectedFuel.value) {
      const p = (station.fuels ?? [])
        .filter((f) => fuelMatchesMode(f) && f.name === selectedFuel.value)
        .map((f) => Number(f.price))
        .filter((p) => Number.isFinite(p))
      color = p.length ? priceColor(Math.min(...p), minPrice, maxPrice) : '#aaaaaa'
    }

    const marker = L.marker([station.location.lat, station.location.lng], {
      icon: coloredMarkerIcon(color),
    })
    const fuelsHtml = (station.fuels ?? [])
      .filter((f) => fuelMatchesMode(f))
      .map(
        (f) =>
          `<div class="popup-row"><span>${f.name} (${f.isSelf ? 'Self' : 'Servito'})</span><strong>€ ${Number(f.price).toFixed(3)}</strong></div>`,
      )
      .join('')
    const mapsLink = `<a href="https://www.google.com/maps/dir/?api=1&destination=${station.location.lat},${station.location.lng}" target="_blank" rel="noopener noreferrer" class="maps-btn"><span class="material-symbols-rounded">directions_car</span> Indicazioni</a>`
    marker.bindPopup(
      `<div class="popup-card"><h3>${station.name}</h3><p>${station.brand ?? 'n/d'}</p><div>${fuelsHtml}</div>${mapsLink}</div>`,
    )
    markerByStationId.set(station.id, marker)
    clusterLayer.value.addLayer(marker)
  }
}

function focusStation(stationId) {
  const marker = markerByStationId.get(stationId)
  if (!marker || !map.value) return
  clusterLayer.value.zoomToShowLayer(marker, () => {
    map.value.setView(marker.getLatLng(), Math.max(map.value.getZoom(), 14), { animate: true })
    marker.openPopup()
  })
}

watch(
  isDarkTheme,
  (dark) => {
    localStorage.setItem('theme', dark ? 'dark' : 'light')
    document.documentElement.classList.toggle('theme-dark', dark)
    if (map.value && lightTileLayer.value && darkTileLayer.value) {
      if (activeTileLayer.value) map.value.removeLayer(activeTileLayer.value)
      const next = dark ? darkTileLayer.value : lightTileLayer.value
      next.addTo(map.value)
      activeTileLayer.value = next
    }
  },
  { immediate: true },
)

watch([routeStart, routeEnd], ([start, end]) => {
  if (start && end) calculateRouteAndFetch()
})

// La deviazione massima cambia il set di distributori: invalida la cache per percorso.
watch(routeRadius, () => {
  routeOptions.value.forEach((option) => {
    option.stations = null
  })
})
watch(filteredStations, applyMarkers)

onMounted(() => {
  viewportMediaQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)
  syncViewportMode()
  viewportMediaQuery.addEventListener('change', syncViewportMode)

  map.value = L.map(mapElement.value, { preferCanvas: true, zoomAnimation: true }).setView(
    [41.9028, 12.4964],
    6,
  )
  lightTileLayer.value = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  })
  darkTileLayer.value = L.tileLayer(
    'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    {
      maxZoom: 20,
      subdomains: 'abcd',
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    },
  )
  activeTileLayer.value = isDarkTheme.value ? darkTileLayer.value : lightTileLayer.value
  activeTileLayer.value.addTo(map.value)

  searchLayer.value = L.layerGroup().addTo(map.value)
  clusterLayer.value = L.markerClusterGroup({
    chunkedLoading: true,
    showCoverageOnHover: false,
    maxClusterRadius: 45,
  })
  map.value.addLayer(clusterLayer.value)

  mapResizeObserver.value = new ResizeObserver(() => scheduleMapInvalidate())
  if (mapElement.value) mapResizeObserver.value.observe(mapElement.value)
})

onUnmounted(() => {
  viewportMediaQuery?.removeEventListener('change', syncViewportMode)
  clearTimeout(citySearchTimer)
  cityAbortController?.abort()
  mapResizeObserver.value?.disconnect()
  if (resizeRafId.value !== null) cancelAnimationFrame(resizeRafId.value)
  if (resizeTimeoutId.value !== null) clearTimeout(resizeTimeoutId.value)
  map.value?.remove()
})
</script>

<template>
  <main class="app-root" :class="{ 'is-mobile': isMobileViewport }">
    <aside
      class="filters-panel"
      :class="{
        'is-open': !isMobileViewport || mobileFiltersOpen,
        'is-minimized': forceFiltersMinimization,
      }"
    >
      <div class="panel-header">
        <div class="header-top-row">
          <div class="filters-copy">
            <h1>Trova percorso</h1>
            <p class="subtitle">Cerca distributori sul tragitto.</p>
          </div>
          <ThemeToggle
            v-if="!isMobileViewport"
            :dark="isDarkTheme"
            @toggle="isDarkTheme = !isDarkTheme"
          />
        </div>

        <div class="route-inputs">
          <div class="route-input-row route-input-row-start">
            <span class="material-symbols-rounded route-icon route-icon-start" aria-hidden="true"
              >trip_origin</span
            >
            <input
              v-model="routeStartLabel"
              @focus="onInputFocus('start')"
              @blur="onInputBlur"
              @input="onRouteInput(routeStartLabel)"
              type="text"
              placeholder="Partenza"
              class="route-input"
              aria-label="Città di partenza"
              autocomplete="off"
            />
            <button
              type="button"
              class="route-locate-btn"
              :class="{ 'is-busy': locatingStart }"
              :disabled="locatingStart"
              title="Usa la posizione del dispositivo"
              aria-label="Usa la posizione del dispositivo come partenza"
              @mousedown.prevent
              @click="useCurrentPositionAsStart"
            >
              <span v-if="locatingStart" class="route-locate-spinner" aria-hidden="true"></span>
              <span v-else class="material-symbols-rounded" aria-hidden="true">my_location</span>
            </button>
          </div>
          <div class="route-connector" aria-hidden="true"></div>
          <div class="route-input-row route-input-row-end">
            <span class="material-symbols-rounded route-icon route-icon-end" aria-hidden="true"
              >place</span
            >
            <input
              v-model="routeEndLabel"
              @focus="onInputFocus('end')"
              @blur="onInputBlur"
              @input="onRouteInput(routeEndLabel)"
              type="text"
              placeholder="Destinazione"
              class="route-input"
              aria-label="Città di destinazione"
              autocomplete="off"
            />
          </div>
          <small v-if="citySuggestionLoading" class="hint-text">Cerco suggerimenti...</small>

          <div
            v-if="citySuggestions.length > 0 && activeInput !== null"
            class="city-dropdown"
            role="listbox"
          >
            <button
              v-for="city in citySuggestions"
              :key="city.key"
              class="city-dropdown-item"
              @mousedown.prevent="selectSuggestion(city)"
              role="option"
            >
              {{ city.label }}
            </button>
          </div>
        </div>

        <div class="link-import">
          <p v-if="preferTollFreeRoute && routeOptions.length > 0" class="link-import-note">
            <span class="material-symbols-rounded" aria-hidden="true">toll</span>
            Dal link: percorso senza pedaggi
          </p>
          <button
            v-if="!linkImportOpen"
            type="button"
            class="link-import-toggle"
            @click="linkImportOpen = true"
          >
            <span class="material-symbols-rounded" aria-hidden="true">link</span>
            Importa percorso da Google Maps
          </button>

          <div v-else class="link-import-form">
            <input
              v-model="linkImportValue"
              type="url"
              inputmode="url"
              placeholder="Incolla qui il link condiviso"
              class="link-import-input"
              aria-label="Link Google Maps"
              autocomplete="off"
              @keyup.enter="importGoogleMapsLink"
            />
            <button
              type="button"
              class="link-import-submit"
              :disabled="importingLink || !linkImportValue.trim()"
              @click="importGoogleMapsLink"
            >
              <span v-if="importingLink" class="route-locate-spinner" aria-hidden="true"></span>
              <span v-else>Importa</span>
            </button>
            <button
              type="button"
              class="link-import-close"
              aria-label="Chiudi"
              @click="linkImportOpen = false"
            >
              <span class="material-symbols-rounded" aria-hidden="true">close</span>
            </button>
          </div>

          <div v-if="routeWaypoints.length > 0" class="waypoint-chips">
            <span class="waypoint-chips-label">Tappe importate</span>
            <span v-for="(waypoint, index) in routeWaypoints" :key="index" class="waypoint-chip">
              {{ waypoint.label }}
              <button
                type="button"
                aria-label="Rimuovi tappa"
                @click="routeWaypoints.splice(index, 1)"
              >
                <span class="material-symbols-rounded" aria-hidden="true">close</span>
              </button>
            </span>
          </div>
        </div>

        <div
          v-if="routeOptions.length > 1"
          class="route-options"
          role="group"
          aria-label="Percorsi alternativi"
        >
          <button
            v-for="(option, index) in routeOptions"
            :key="option.id"
            type="button"
            class="route-option"
            :class="{ 'is-active': index === activeRouteIndex }"
            :aria-pressed="index === activeRouteIndex"
            @click="selectRoute(index)"
          >
            <strong class="route-option-distance">{{ formatDistance(option.distanceKm) }}</strong>
            <span class="route-option-meta">
              <span v-if="option.hasToll === false">Nessun pedaggio</span>
              <span v-else-if="option.hasToll">Pedaggi</span>
              <span v-if="index === shortestRouteIndex">· Più corto</span>
              <span v-else-if="option.stations">· {{ option.stations.length }} distr.</span>
            </span>
          </button>
        </div>
      </div>

      <div class="filters-drawer" ref="filtersPanelElement" :style="mobileFiltersPanelStyle">
        <div class="filters-scroll-content">
          <div class="filters-body">
            <div class="filters-grid">
              <div class="filter-field">
                <span class="filter-label">Deviazione massima</span>
                <div class="radius-row">
                  <input
                    type="range"
                    v-model.number="routeRadius"
                    min="1"
                    max="10"
                    step="1"
                    :style="{ '--val': routeRadius }"
                    class="range-slider"
                    aria-label="Deviazione massima in km"
                  />
                  <span class="radius-value">{{ routeRadius }} km</span>
                </div>
              </div>
            </div>

            <div class="actions">
              <button @click="calculateRouteAndFetch" :disabled="loading" class="primary-btn">
                <span class="material-symbols-rounded" aria-hidden="true">route</span>
                {{ loading ? 'Ricerca in corso...' : 'Trova distributori' }}
              </button>
            </div>

            <div class="actions">
              <RouterLink to="/map" class="btn-link">
                <span class="material-symbols-rounded btn-link-icon">map</span>
                <span class="btn-link-copy">
                  <strong>Mostra mappa</strong>
                  <small>Tutti i distributori in zona</small>
                </span>
                <span class="material-symbols-rounded btn-link-arrow">arrow_forward</span>
              </RouterLink>
            </div>

            <p v-if="errorMessage" class="error">{{ errorMessage }}</p>

            <div v-if="isMobileViewport" class="mobile-theme-toggle-row">
              <ThemeToggle :dark="isDarkTheme" @toggle="isDarkTheme = !isDarkTheme" />
            </div>
          </div>
        </div>

        <div
          v-if="isMobileViewport"
          class="panel-grip panel-grip-drawer"
          @click.stop="toggleMobilePanel('filters')"
          @touchstart.passive="startMobileSwipe('filters', $event)"
          @touchmove.prevent="moveMobileSwipe('filters', $event)"
          @touchend="endMobileSwipe('filters')"
        >
          <span class="grip-bar"></span>
        </div>
      </div>
    </aside>

    <section class="content-area">
      <div class="map-wrapper">
        <section ref="mapElement" class="map-area" />
        <FuelQuickToggle v-if="showQuickFuel" :state="activeQuickFuel" @cycle="cycleQuickFuel" />
        <Transition name="fade">
          <div v-if="routeLoading" class="map-loading-overlay">
            <div class="spinner"></div>
          </div>
        </Transition>

        <Transition name="fade">
          <div v-if="stationsLoading" class="map-progress" role="status" aria-live="polite">
            <div class="map-progress-row">
              <span class="map-progress-spinner" aria-hidden="true"></span>
              <span class="map-progress-text">
                {{ stations.length }} distributori · {{ stationsPercent }}%
              </span>
            </div>
            <div class="map-progress-track">
              <div class="map-progress-fill" :style="{ width: `${stationsPercent}%` }"></div>
            </div>
          </div>
        </Transition>
      </div>

      <aside
        ref="resultsPanelElement"
        class="results-panel"
        :class="{
          'is-open': !isMobileViewport || mobileResultsOpen,
          'is-minimized': forceResultsMinimization,
        }"
        :style="mobileResultsPanelStyle"
      >
        <div
          class="panel-header panel-header-bottom"
          @touchstart.passive="startMobileSwipe('results', $event)"
          @touchmove.prevent="moveMobileSwipe('results', $event)"
          @touchend="endMobileSwipe('results')"
        >
          <div class="panel-grip panel-grip-bottom" @click.stop="toggleMobilePanel('results')">
            <span class="grip-bar"></span>
          </div>
          <div class="results-head">
            <div class="results-head-title">
              <h2>Risultati</h2>
              <p class="results-count">
                Totale: <strong>{{ resultItems.length }}</strong>
              </p>
            </div>
            <div class="results-selects">
              <label class="sort-label">
                Carburante
                <select v-model="selectedFuel">
                  <option value="">Tutti</option>
                  <option v-for="fuel in uniqueFuelNames" :key="fuel" :value="fuel">
                    {{ fuel }}
                  </option>
                </select>
              </label>
              <label class="sort-label">
                Ordina per
                <select v-model="resultsSort">
                  <option value="lowest-price">Prezzo minimo</option>
                  <option value="fuel-price">{{ selectedFuelSortLabel }}</option>
                </select>
              </label>
            </div>
          </div>

          <div class="results-filters">
            <div class="advanced-toggle" @click="showResultsAdvanced = !showResultsAdvanced">
              <span>Filtri avanzati</span>
              <span class="material-symbols-rounded" :class="{ rotated: showResultsAdvanced }"
                >expand_more</span
              >
            </div>
            <template v-if="showResultsAdvanced">
              <div class="filter-field">
                <span class="filter-label">Tipo erogazione</span>
                <div class="seg-control">
                  <button :class="{ 'is-active': fuelMode === 'all' }" @click="fuelMode = 'all'">
                    Tutti
                  </button>
                  <button :class="{ 'is-active': fuelMode === 'self' }" @click="fuelMode = 'self'">
                    Self
                  </button>
                  <button
                    :class="{ 'is-active': fuelMode === 'servito' }"
                    @click="fuelMode = 'servito'"
                  >
                    Servito
                  </button>
                </div>
              </div>
              <div class="float-field">
                <input v-model="maxPrice" type="number" step="0.001" placeholder=" " />
                <label>Prezzo massimo (€)</label>
              </div>
            </template>
          </div>
        </div>

        <ul class="results-list">
          <template v-if="loading && resultItems.length === 0">
            <li v-for="i in 4" :key="`skel-${i}`" class="skeleton-card">
              <div class="skel skel-title"></div>
              <div class="skel skel-meta"></div>
              <div class="skel skel-chips"></div>
            </li>
          </template>
          <template v-else>
            <li v-if="resultItems.length === 0">
              <div class="empty-state">
                <span class="material-symbols-rounded" aria-hidden="true">route</span>
                <p>Nessun distributore trovato</p>
                <small>Inserisci partenza e destinazione, poi cerca</small>
              </div>
            </li>
            <li v-for="item in resultItems" :key="item.id">
              <button class="result-item" @click="focusStation(item.id)">
                <div class="result-item-header">
                  <div class="result-item-info">
                    <div class="result-title-row">
                      <span class="result-title">{{ item.name }}</span>
                    </div>
                    <div class="result-meta-row">
                      <span class="result-brand">{{ item.brand }}</span>
                    </div>
                  </div>
                  <MapsDirectionsButton
                    v-if="item.location?.lat"
                    :lat="item.location.lat"
                    :lng="item.location.lng"
                  />
                </div>
                <div v-if="item.fuelOverview.length > 0" class="fuel-overview">
                  <span
                    v-for="fuel in item.fuelOverview"
                    :key="`${item.id}-${fuel.name}`"
                    class="fuel-chip"
                  >
                    {{ fuel.name }}: € {{ formatPrice(fuel.price) }}
                  </span>
                </div>
                <span v-else class="result-price muted">Nessun carburante disponibile</span>
              </button>
            </li>
          </template>
        </ul>
      </aside>
    </section>
  </main>
</template>

<style scoped>
@import '../assets/styles/map-shared.css';

/* Route inputs — always visible in panel-header */
.route-inputs {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  position: relative;
}

/* Custom city dropdown */
.city-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 200;
  background: var(--panel-bg);
  border: 1px solid var(--input-border);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.14);
  overflow: hidden;
  max-height: 220px;
  overflow-y: auto;
}

.city-dropdown-item {
  display: block;
  width: 100%;
  text-align: left;
  padding: 10px 14px;
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--border-color);
  font-size: 0.83rem;
  color: var(--text-primary);
  cursor: pointer;
  font-weight: 400;
  font-family: inherit;
  transition: background 0.12s ease;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.city-dropdown-item:last-child {
  border-bottom: none;
}

.city-dropdown-item:hover {
  background: var(--card-bg-hover);
  color: var(--primary);
}

.route-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 50px;
  box-sizing: border-box;
  background: var(--input-bg);
  border: 1px solid var(--input-border);
  padding: 9px 12px;
  position: relative;
  transition: border-color 0.15s ease;
}

.route-input-row-start {
  border-radius: 10px 10px 0 0;
  border-bottom-width: 0;
}

.route-input-row-end {
  border-radius: 0 0 10px 10px;
}

.route-input-row:focus-within {
  border-color: var(--primary-light);
  z-index: 1;
}

.route-input-row-start:focus-within {
  border-bottom-width: 0;
}

.route-icon {
  font-size: 18px;
  flex-shrink: 0;
  font-variation-settings:
    'FILL' 1,
    'wght' 500,
    'GRAD' 0,
    'opsz' 24;
}

.route-icon-start {
  color: var(--primary);
}
.route-icon-end {
  color: var(--primary-light);
}

.map-progress {
  position: absolute;
  left: 24px;
  bottom: 30px;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 170px;
  padding: 9px 12px;
  border-radius: 14px;
  background: var(--panel-bg);
  border: 1px solid var(--border-color);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  pointer-events: none;
}

.map-progress-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.map-progress-text {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
}

.map-progress-spinner {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 2px solid var(--border-color);
  border-top-color: var(--primary);
  animation: route-locate-spin 0.7s linear infinite;
}

.map-progress-track {
  height: 4px;
  border-radius: 999px;
  background: var(--border-color);
  overflow: hidden;
}

.map-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--primary);
  transition: width 0.3s ease;
}

@media (max-width: 960px) {
  .map-progress {
    left: 16px;
    right: 90px;
    bottom: 84px;
    min-width: 0;
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.2);
  }
}

.link-import {
  margin-top: 10px;
}

.link-import-note {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0 0 6px;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-muted);
}

.link-import-note .material-symbols-rounded {
  font-size: 15px;
}

.link-import-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  border: none;
  background: transparent;
  color: var(--primary);
  font-family: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.link-import-toggle .material-symbols-rounded {
  font-size: 17px;
}

.link-import-form {
  display: flex;
  align-items: center;
  gap: 6px;
}

.link-import-input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  font-size: 0.8rem;
  font-family: inherit;
  color: var(--text-primary);
  background: var(--input-bg);
  border: 1px solid var(--input-border);
  border-radius: 10px;
  outline: none;
}

.link-import-input:focus {
  border-color: var(--primary-light);
}

.link-import-submit {
  flex-shrink: 0;
  min-width: 74px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 12px;
  border: none;
  border-radius: 10px;
  background: var(--primary);
  color: #fff;
  font-family: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.link-import-submit:disabled {
  opacity: 0.55;
  cursor: default;
}

.link-import-close {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.link-import-close .material-symbols-rounded {
  font-size: 18px;
}

.waypoint-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.waypoint-chips-label {
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--text-muted);
}

.waypoint-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  padding: 3px 4px 3px 9px;
  border-radius: 999px;
  background: var(--input-bg);
  border: 1px solid var(--border-color);
  font-size: 0.72rem;
  color: var(--text-primary);
}

.waypoint-chip button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.waypoint-chip button .material-symbols-rounded {
  font-size: 14px;
}

.route-options {
  display: flex;
  gap: 8px;
  margin-top: 10px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}

.route-options::-webkit-scrollbar {
  display: none;
}

.route-option {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: 7px 12px;
  border-radius: 999px;
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  color: var(--text-primary);
  font-family: inherit;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.route-option:hover:not(:disabled) {
  border-color: var(--primary-light);
}

.route-option:disabled {
  opacity: 0.6;
  cursor: default;
}

.route-option.is-active {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.route-option-distance {
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.15;
  white-space: nowrap;
}

.route-option-meta {
  display: flex;
  gap: 4px;
  font-size: 0.7rem;
  opacity: 0.8;
  white-space: nowrap;
}

.route-locate-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--primary);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.route-locate-btn:hover:not(:disabled) {
  background: var(--card-bg-hover);
}

.route-locate-btn:disabled {
  cursor: default;
}

.route-locate-btn .material-symbols-rounded {
  font-size: 19px;
}

.route-locate-spinner {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid var(--border-color);
  border-top-color: var(--primary);
  animation: route-locate-spin 0.7s linear infinite;
}

@keyframes route-locate-spin {
  to {
    transform: rotate(360deg);
  }
}

.route-input {
  flex: 1;
  min-width: 0;
  border: none !important;
  background: transparent !important;
  padding: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  outline: none !important;
  font-size: 0.92rem;
  color: var(--text-primary);
  font-family: inherit;
}

.route-input::placeholder {
  color: var(--text-muted);
}

.route-connector {
  width: 2px;
  height: 6px;
  background: var(--border-color);
  margin-left: 22px;
  flex-shrink: 0;
}

/* Fade transition for loading overlay */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.22s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* Primary action button */
.primary-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 1rem;
  padding: 12px;
}

.filters-drawer,
.results-panel {
  transition:
    transform 0.35s cubic-bezier(0.25, 1, 0.5, 1),
    opacity 0.3s ease;
  will-change: transform;
}

.filters-drawer.is-dragging,
.results-panel.is-dragging {
  transition: none;
}
</style>
