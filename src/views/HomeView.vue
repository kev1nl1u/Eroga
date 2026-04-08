<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet.markercluster'
import stationMarkerIconUrl from '../assets/marker-pin.svg'

const API_URL = '/ospzApi/search/zone'
const MIN_RADIUS_KM = 1
const MAX_RADIUS_KM = 10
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
const markerByStationId = new Map()
const stationMarkerIcon = L.icon({
  iconUrl: stationMarkerIconUrl,
  iconRetinaUrl: stationMarkerIconUrl,
  iconSize: [36, 52],
  iconAnchor: [18, 50],
  popupAnchor: [0, -40],
  tooltipAnchor: [0, -34],
})

function getInitialThemePreference() {
  if (typeof window === 'undefined') {
    return false
  }

  const savedTheme = window.localStorage.getItem('theme')
  if (savedTheme === 'dark') {
    return true
  }
  if (savedTheme === 'light') {
    return false
  }

  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

const isDarkTheme = ref(getInitialThemePreference())

const loading = ref(false)
const errorMessage = ref('')
const isMobileViewport = ref(false)
const mobileFiltersOpen = ref(false)
const mobileResultsOpen = ref(false)
const mobileFiltersDragOffset = ref(null)
const mobileResultsDragOffset = ref(null)

const userPosition = ref({ lat: 45.1515538, lng: 10.3828899 })
const radius = ref(10)
const stations = ref([])

const selectedFuel = ref('')
const fuelMode = ref('all')
const maxPrice = ref('')
const query = ref('')
const citySearch = ref('')
const citySuggestions = ref([])
const citySuggestionLoading = ref(false)
const resultsSort = ref('distance')

const activePanelDrag = ref({ panel: null, startY: 0, baseOffset: 0, moved: false })
let viewportMediaQuery = null
let ignorePanelToggleUntil = { filters: 0, results: 0 }

let citySearchTimer = null
let cityAbortController = null

function normalizeText(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

function cityNameFromNominatim(item) {
  const address = item?.address ?? {}
  return (
    address.city ??
    address.town ??
    address.municipality ??
    address.village ??
    address.county ??
    item?.name ??
    ''
  )
}

function cityRank(item, searchText) {
  const search = normalizeText(searchText)
  const address = item?.address ?? {}
  const candidates = [
    item?.name,
    cityNameFromNominatim(item),
    address.city,
    address.town,
    address.municipality,
    address.village,
    address.county,
  ]
    .filter(Boolean)
    .map((value) => normalizeText(value))

  let score = 0

  if (candidates.some((value) => value === search)) {
    score += 100
  } else if (candidates.some((value) => value.startsWith(search))) {
    score += 70
  } else if (candidates.some((value) => value.includes(search))) {
    score += 30
  }

  if (['city', 'town', 'municipality'].includes(item?.addresstype)) {
    score += 25
  }
  if (item?.class === 'boundary' && item?.type === 'administrative') {
    score += 15
  }

  score += Number(item?.importance ?? 0)

  return score
}

async function fetchNominatim(params, signal) {
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
    signal,
  })

  if (!response.ok) {
    throw new Error('Errore ricerca citta')
  }

  return response.json()
}

const uniqueFuelNames = computed(() => {
  const names = new Set()

  for (const station of stations.value) {
    for (const fuel of station.fuels ?? []) {
      if (fuel.name) {
        names.add(fuel.name)
      }
    }
  }

  return [...names].sort((a, b) => a.localeCompare(b, 'it'))
})

const selectedFuelSortLabel = computed(() => {
  const fuelName = String(selectedFuel.value ?? '').trim().toLowerCase()

  if (!fuelName) {
    return 'Prezzo carburante selezionato'
  }

  return `Prezzo minimo ${fuelName} (selezionato)`
})

const filteredStations = computed(() => {
  const text = query.value.trim().toLowerCase()
  const max = Number(maxPrice.value)
  const hasMax = Number.isFinite(max) && max > 0

  return stations.value.filter((station) => {
    const stationName = `${station.name ?? ''} ${station.brand ?? ''}`.toLowerCase()
    if (text && !stationName.includes(text)) {
      return false
    }

    const matchingFuel = (station.fuels ?? []).filter((fuel) => {
      if (selectedFuel.value && fuel.name !== selectedFuel.value) {
        return false
      }
      if (!fuelMatchesMode(fuel)) {
        return false
      }
      if (hasMax && Number(fuel.price) > max) {
        return false
      }
      return true
    })

    return matchingFuel.length > 0
  })
})

const visibleCount = computed(() => filteredStations.value.length)

const resultItems = computed(() => {
  return filteredStations.value
    .map((station) => {
      const fuelOverviewMap = new Map()

      for (const fuel of station.fuels ?? []) {
        if (!fuelMatchesMode(fuel)) {
          continue
        }
        const fuelPrice = Number(fuel.price)
        if (!Number.isFinite(fuelPrice)) {
          continue
        }

        const prevValue = fuelOverviewMap.get(fuel.name)
        if (!Number.isFinite(prevValue) || fuelPrice < prevValue) {
          fuelOverviewMap.set(fuel.name, fuelPrice)
        }
      }

      const fuelOverview = [...fuelOverviewMap.entries()]
        .map(([name, price]) => ({ name, price }))
        .sort((a, b) => a.name.localeCompare(b.name, 'it'))

      const allPrices = (station.fuels ?? [])
        .filter((fuel) => fuelMatchesMode(fuel))
        .map((fuel) => Number(fuel.price))
        .filter((price) => Number.isFinite(price))

      const selectedFuelPrices = (station.fuels ?? [])
        .filter((fuel) => {
          if (!fuelMatchesMode(fuel)) {
            return false
          }
          if (!selectedFuel.value) {
            return true
          }
          return fuel.name === selectedFuel.value
        })
        .map((fuel) => Number(fuel.price))
        .filter((price) => Number.isFinite(price))

      const lowestPrice = allPrices.length > 0 ? Math.min(...allPrices) : null
      const selectedFuelPrice =
        selectedFuelPrices.length > 0 ? Math.min(...selectedFuelPrices) : null
      const distance = Number(station.distance ?? Number.POSITIVE_INFINITY)

      return {
        id: station.id,
        raw: station,
        name: station.name ?? 'Distributore',
        brand: station.brand ?? 'Brand n/d',
        city: getStationCity(station),
        distance,
        lowestPrice,
        selectedFuelPrice,
        fuelOverview,
      }
    })
    .sort((a, b) => {
      if (resultsSort.value === 'fuel-price') {
        const aPrice = a.selectedFuelPrice ?? Number.POSITIVE_INFINITY
        const bPrice = b.selectedFuelPrice ?? Number.POSITIVE_INFINITY
        if (aPrice !== bPrice) {
          return aPrice - bPrice
        }
      }

      if (resultsSort.value === 'lowest-price') {
        const aPrice = a.lowestPrice ?? Number.POSITIVE_INFINITY
        const bPrice = b.lowestPrice ?? Number.POSITIVE_INFINITY
        if (aPrice !== bPrice) {
          return aPrice - bPrice
        }
      }

      return a.distance - b.distance
    })
})

const mobileFiltersPanelStyle = computed(() => {
  if (!isMobileViewport.value || mobileFiltersDragOffset.value === null) {
    return null
  }

  return {
    transform: `translateY(${mobileFiltersDragOffset.value}px)`,
  }
})

const mobileResultsPanelStyle = computed(() => {
  if (!isMobileViewport.value || mobileResultsDragOffset.value === null) {
    return null
  }

  return {
    transform: `translateY(${mobileResultsDragOffset.value}px)`,
  }
})

const forceFiltersMinimization = computed(() => isMobileViewport.value && mobileResultsOpen.value)

function formatPrice(price) {
  return Number(price).toLocaleString('it-IT', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })
}

function formatDistance(distance) {
  return Number(distance).toLocaleString('it-IT', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function filtersClosedOffset() {
  const drawer = filtersPanelElement.value
  if (!drawer) return 0
  const drawerHeight = drawer.offsetHeight
  const grip = drawer.querySelector('.panel-grip-drawer')
  const gripHeight = grip ? grip.offsetHeight : 22 // Cambiato da 34 a 22
  return -(drawerHeight - gripHeight)
}

function resultsClosedOffset() {
  const panelHeight = resultsPanelElement.value?.offsetHeight ?? 0
  return Math.max(0, panelHeight - 60)
}

function normalizedRadius(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    return MIN_RADIUS_KM
  }
  return Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, parsed))
}

function sortedFuels(fuels) {
  return [...(fuels ?? [])].sort((a, b) => Number(a.price) - Number(b.price))
}

function fuelMatchesMode(fuel) {
  if (fuelMode.value === 'self') {
    return !!fuel.isSelf
  }
  if (fuelMode.value === 'servito') {
    return !fuel.isSelf
  }
  return true
}

function getStationCity(station) { // Ritorna quasi sempre n/d
  const directCity =
    station.city ?? station.municipality ?? station.comune ?? station.town ?? station.locality
  if (directCity) {
    return String(directCity)
  }

  const address = station.address
  if (!address || typeof address !== 'string') {
    return 'n/d'
  }

  const segments = address
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

  return segments.length > 0 ? segments[segments.length - 1] : 'n/d'
}

function popupHtml(station) {
  const fuels = sortedFuels(station.fuels)
    .filter((fuel) => fuelMatchesMode(fuel))
    .map((fuel) => {
      const mode = fuel.isSelf ? 'Self' : 'Servito'
      return `
        <div class="popup-row">
          <span>${fuel.name} (${mode})</span>
          <strong>€ ${formatPrice(fuel.price)}</strong>
        </div>
      `
    })
    .join('')

  const lat = station.location?.lat
  const lng = station.location?.lng
  const mapsLink = lat && lng ? `<a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noopener noreferrer" class="maps-btn"><span class="material-symbols-rounded">directions_car</span> Indicazioni</a>` : ''

  return `
    <div class="popup-card">
      <h3>${station.name}</h3>
      <p>${station.brand ?? 'Brand n/d'} · ${Number(
        station.distance ?? 0,
      ).toFixed(2)} km</p>
      <div class="popup-list">${fuels || '<em>Nessun prezzo disponibile</em>'}</div>
      ${mapsLink}
    </div>
  `
}

function updateSearchOverlay() {
  if (!searchLayer.value) {
    return
  }

  searchLayer.value.clearLayers()

  const lat = Number(userPosition.value.lat)
  const lng = Number(userPosition.value.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return
  }

  const safeRadius = normalizedRadius(radius.value)

  // Colori dinamici basati sul tema (Material Design consiglia colori desaturati in dark mode)
  const strokeColor = isDarkTheme.value ? '#81c784' : '#1d6f56'
  const fillColor = isDarkTheme.value ? '#a5d6a7' : '#68d1ac'
  const markerBorder = isDarkTheme.value ? '#1e1e1e' : '#0d3b2e'

  const radiusCircle = L.circle([lat, lng], {
    radius: safeRadius * 1000,
    color: strokeColor,
    weight: 2,
    fillColor: fillColor,
    fillOpacity: 0.14,
    dashArray: '6 6',
  })

  const positionMarker = L.circleMarker([lat, lng], {
    radius: 8,
    color: markerBorder,
    fillColor: strokeColor,
    fillOpacity: 1,
    weight: 2,
  }).bindTooltip('Posizione di ricerca', { direction: 'top', offset: [0, -8] })

  searchLayer.value.addLayer(radiusCircle)
  searchLayer.value.addLayer(positionMarker)
}

function updateMapTheme() {
  if (!map.value || !lightTileLayer.value || !darkTileLayer.value) {
    return
  }

  const nextLayer = isDarkTheme.value ? darkTileLayer.value : lightTileLayer.value

  if (activeTileLayer.value && map.value.hasLayer(activeTileLayer.value)) {
    map.value.removeLayer(activeTileLayer.value)
  }

  nextLayer.addTo(map.value)
  activeTileLayer.value = nextLayer
}

function markerForStation(station) {
  const lat = station.location?.lat
  const lng = station.location?.lng

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null
  }

  const matchingFuels = (station.fuels ?? []).filter((fuel) => {
    if (!fuelMatchesMode(fuel)) {
      return false
    }
    if (!selectedFuel.value) {
      return true
    }
    return fuel.name === selectedFuel.value
  })

  const tooltipFuel = matchingFuels
    .map((fuel) => ({
      name: fuel.name,
      price: Number(fuel.price),
    }))
    .filter((fuel) => Number.isFinite(fuel.price))
    .sort((a, b) => a.price - b.price)[0]

  const marker = L.marker([lat, lng], { icon: stationMarkerIcon })
  marker.bindPopup(popupHtml(station), { maxWidth: 340 })
  if (tooltipFuel) {
    marker.bindTooltip(`${tooltipFuel.name}: € ${formatPrice(tooltipFuel.price)}`, {
      direction: 'top',
      offset: [0, -12],
      opacity: 0.9,
    })
  }

  return marker
}

function applyMarkers() {
  if (!clusterLayer.value) {
    return
  }

  clusterLayer.value.clearLayers()
  markerByStationId.clear()

  for (const station of filteredStations.value) {
    const marker = markerForStation(station)
    if (!marker) {
      continue
    }
    markerByStationId.set(station.id, marker)
    clusterLayer.value.addLayer(marker)
  }
}

function focusStation(stationId) {
  if (!map.value || !clusterLayer.value) {
    return
  }

  const marker = markerByStationId.get(stationId)
  if (!marker) {
    return
  }

  clusterLayer.value.zoomToShowLayer(marker, () => {
    const point = marker.getLatLng()
    map.value.setView(point, Math.max(map.value.getZoom(), 14), { animate: true })
    marker.openPopup()
  })
}

function syncViewportMode() {
  const nextIsMobile = viewportMediaQuery
    ? viewportMediaQuery.matches
    : window.innerWidth <= MOBILE_BREAKPOINT

  isMobileViewport.value = nextIsMobile
  if (nextIsMobile) {
    mobileFiltersOpen.value = false
    mobileResultsOpen.value = false
  } else {
    mobileFiltersOpen.value = true
    mobileResultsOpen.value = true
  }

  mobileFiltersDragOffset.value = null
  mobileResultsDragOffset.value = null

  scheduleMapInvalidate()
}

function startMobileSwipe(panel, event) {
  if (!isMobileViewport.value) {
    return
  }

  const touch = event.touches?.[0]
  if (!touch) {
    return
  }

  const baseOffset =
    panel === 'filters'
      ? mobileFiltersOpen.value
        ? 0
        : filtersClosedOffset()
      : mobileResultsOpen.value
        ? 0
        : resultsClosedOffset()

  activePanelDrag.value = {
    panel,
    startY: touch.clientY,
    baseOffset,
    moved: false,
  }

  if (panel === 'filters') {
    mobileFiltersDragOffset.value = baseOffset
    return
  }

  mobileResultsDragOffset.value = baseOffset
}

function moveMobileSwipe(panel, event) {
  const touch = event.touches?.[0]
  if (!touch) {
    return
  }

  const dragState = activePanelDrag.value
  if (!dragState.panel || dragState.panel !== panel) {
    return
  }

  const deltaY = touch.clientY - dragState.startY
  const hasMoved = dragState.moved || Math.abs(deltaY) > 2
  activePanelDrag.value = {
    ...dragState,
    moved: hasMoved,
  }

  if (panel === 'filters') {
    const minOffset = filtersClosedOffset()
    mobileFiltersDragOffset.value = clamp(dragState.baseOffset + deltaY, minOffset, 0)
    return
  }

  const maxOffset = resultsClosedOffset()
  mobileResultsDragOffset.value = clamp(dragState.baseOffset + deltaY, 0, maxOffset)
}

function endMobileSwipe(panel) {
  const dragState = activePanelDrag.value
  if (!dragState.panel || dragState.panel !== panel) {
    return
  }

  if (panel === 'filters') {
    const minOffset = filtersClosedOffset()
    const finalOffset = mobileFiltersDragOffset.value ?? dragState.baseOffset
    mobileFiltersOpen.value = finalOffset > minOffset / 2
    mobileFiltersDragOffset.value = null
    
    // Se il trascinamento ha APERTO i filtri, CHIUDIAMO i risultati
    if (mobileFiltersOpen.value) {
      mobileResultsOpen.value = false
      mobileResultsDragOffset.value = null
    }

  } else {
    const maxOffset = resultsClosedOffset()
    const finalOffset = mobileResultsDragOffset.value ?? dragState.baseOffset
    mobileResultsOpen.value = finalOffset < maxOffset / 2
    mobileResultsDragOffset.value = null
    
    // Se il trascinamento ha APERTO i risultati, CHIUDIAMO i filtri
    if (mobileResultsOpen.value) {
      mobileFiltersOpen.value = false
      mobileFiltersDragOffset.value = null
    }
  }

  if (dragState.moved) {
    ignorePanelToggleUntil = {
      ...ignorePanelToggleUntil,
      [panel]: Date.now() + 250,
    }
  }

  activePanelDrag.value = {
    panel: null,
    startY: 0,
    baseOffset: 0,
    moved: false,
  }
}

function toggleMobilePanel(panel) {
  if (Date.now() < (ignorePanelToggleUntil[panel] ?? 0)) {
    return
  }

  if (panel === 'filters') {
    mobileFiltersOpen.value = !mobileFiltersOpen.value
    mobileFiltersDragOffset.value = null
    
    // Se stiamo APRENDO i filtri, CHIUDIAMO i risultati
    if (mobileFiltersOpen.value) {
      mobileResultsOpen.value = false
      mobileResultsDragOffset.value = null
    }
    return
  }

  // Logica per i risultati
  mobileResultsOpen.value = !mobileResultsOpen.value
  mobileResultsDragOffset.value = null
  
  // Se stiamo APRENDO i risultati, CHIUDIAMO i filtri
  if (mobileResultsOpen.value) {
    mobileFiltersOpen.value = false
    mobileFiltersDragOffset.value = null
  }
}

async function fetchCitySuggestions(searchText) {
  const trimmedText = searchText?.trim()
  if (!trimmedText || trimmedText.length < 2) {
    citySuggestions.value = []
    return
  }

  citySuggestionLoading.value = true

  if (cityAbortController) {
    cityAbortController.abort()
  }
  cityAbortController = new AbortController()

  try {
    const structuredParams = new URLSearchParams({
      format: 'jsonv2',
      limit: '10',
      countrycodes: 'it',
      addressdetails: '1',
      dedupe: '1',
      city: trimmedText,
    })

    const fallbackParams = new URLSearchParams({
      format: 'jsonv2',
      limit: '10',
      countrycodes: 'it',
      addressdetails: '1',
      dedupe: '1',
      featuretype: 'city',
      q: `${trimmedText}, Italia`,
    })

    const structuredPayload = await fetchNominatim(structuredParams, cityAbortController.signal)
    const fallbackPayload = await fetchNominatim(fallbackParams, cityAbortController.signal)
    const mergedPayload = [...(structuredPayload ?? []), ...(fallbackPayload ?? [])]

    const dedupedPayload = mergedPayload.filter(
      (item, index, array) =>
        array.findIndex((candidate) => {
          return (
            candidate.osm_type === item.osm_type &&
            candidate.osm_id === item.osm_id &&
            candidate.place_id === item.place_id
          )
        }) === index,
    )

    citySuggestions.value = dedupedPayload
      .map((item) => ({
        key: item.place_id,
        label: item.display_name,
        cityName: cityNameFromNominatim(item),
        lat: Number(item.lat),
        lng: Number(item.lon),
        score: cityRank(item, trimmedText),
      }))
      .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lng))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
  } catch (error) {
    if (error?.name !== 'AbortError') {
      citySuggestions.value = []
    }
  } finally {
    citySuggestionLoading.value = false
  }
}

async function applyCitySuggestion(selectedLabel) {
  const normalizedSelected = normalizeText(selectedLabel)

  let matched = citySuggestions.value.find((item) => item.label === selectedLabel)

  if (!matched && normalizedSelected) {
    matched = citySuggestions.value.find(
      (item) => normalizeText(item.cityName) === normalizedSelected,
    )
  }

  if (!matched && normalizedSelected) {
    matched = [...citySuggestions.value].sort((a, b) => {
      const aExact = normalizeText(a.cityName) === normalizedSelected ? 1 : 0
      const bExact = normalizeText(b.cityName) === normalizedSelected ? 1 : 0
      if (aExact !== bExact) {
        return bExact - aExact
      }

      const aStarts = normalizeText(a.cityName).startsWith(normalizedSelected) ? 1 : 0
      const bStarts = normalizeText(b.cityName).startsWith(normalizedSelected) ? 1 : 0
      if (aStarts !== bStarts) {
        return bStarts - aStarts
      }

      return b.score - a.score
    })[0]
  }

  if (!matched) {
    return
  }

  userPosition.value = {
    lat: matched.lat,
    lng: matched.lng,
  }

  if (map.value) {
    map.value.setView([matched.lat, matched.lng], 12)
  }

  await fetchStations()
}

function scheduleMapInvalidate() {
  if (!map.value || !mapElement.value) {
    return
  }

  const currentWidth = mapElement.value.clientWidth
  const currentHeight = mapElement.value.clientHeight
  const hasSizeChanged =
    currentWidth !== lastMapSize.value.width || currentHeight !== lastMapSize.value.height

  if (!hasSizeChanged) {
    return
  }

  lastMapSize.value = {
    width: currentWidth,
    height: currentHeight,
  }

  if (resizeRafId.value !== null) {
    cancelAnimationFrame(resizeRafId.value)
  }
  resizeRafId.value = requestAnimationFrame(() => {
    if (map.value) {
      map.value.invalidateSize({ pan: false, animate: false })
    }
  })

  if (resizeTimeoutId.value !== null) {
    clearTimeout(resizeTimeoutId.value)
  }
  resizeTimeoutId.value = setTimeout(() => {
    if (map.value) {
      map.value.invalidateSize({ pan: false, animate: false })
    }
  }, 120)
}

async function fetchStations() {
  loading.value = true
  errorMessage.value = ''
  radius.value = normalizedRadius(radius.value)

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        points: [
          {
            lat: userPosition.value.lat,
            lng: userPosition.value.lng,
          },
        ],
        radius: radius.value,
      }),
    })

    if (!response.ok) {
      throw new Error(`Errore API: ${response.status}`)
    }

    const payload = await response.json()
    if (!payload.success) {
      throw new Error('Risposta API non valida')
    }

    stations.value = payload.results ?? []

    if (Number.isFinite(payload.center?.lat) && Number.isFinite(payload.center?.lng) && map.value) {
      map.value.setView([payload.center.lat, payload.center.lng], 13)
    }

    updateSearchOverlay()
    applyMarkers()
  } catch (error) {
    stations.value = []
    errorMessage.value = error instanceof Error ? error.message : 'Errore sconosciuto'
  } finally {
    loading.value = false
  }
}

function useCurrentPosition() {
  if (!navigator.geolocation) {
    errorMessage.value = 'Geolocalizzazione non supportata dal browser'
    return
  }

  navigator.geolocation.getCurrentPosition(
    (position) => {
      userPosition.value = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      }
      if (map.value) {
        map.value.setView([userPosition.value.lat, userPosition.value.lng], 13)
      }
      updateSearchOverlay()
      fetchStations()
    },
    () => {
      errorMessage.value = 'Permesso geolocalizzazione negato'
    },
    { enableHighAccuracy: true, timeout: 10000 },
  )
}

watch(isDarkTheme, (dark) => {
  localStorage.setItem('theme', dark ? 'dark' : 'light')
  if (dark) {
    document.documentElement.classList.add('theme-dark')
  } else {
    document.documentElement.classList.remove('theme-dark')
  }
  updateMapTheme()
}, { immediate: true })

watch(filteredStations, () => {
  applyMarkers()
})

watch(citySearch, (value) => {
  if (citySearchTimer) {
    clearTimeout(citySearchTimer)
  }

  citySearchTimer = setTimeout(() => {
    fetchCitySuggestions(value)
  }, 320)
})

watch(radius, (value) => {
  const safeRadius = normalizedRadius(value)
  if (safeRadius !== value) {
    radius.value = safeRadius
    return
  }
  updateSearchOverlay()
})

watch(
  () => [userPosition.value.lat, userPosition.value.lng, isDarkTheme.value, radius.value],
  () => {
    updateSearchOverlay()
  },
)

onMounted(() => {
  viewportMediaQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)
  syncViewportMode()
  viewportMediaQuery.addEventListener('change', syncViewportMode)

  map.value = L.map(mapElement.value, {
    zoomControl: true,
    preferCanvas: true,
    zoomAnimation: true,
    fadeAnimation: true,
    markerZoomAnimation: true,
  }).setView([userPosition.value.lat, userPosition.value.lng], 12)

  lightTileLayer.value = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  })

  darkTileLayer.value = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 20,
    subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
  })

  updateMapTheme()

  searchLayer.value = L.layerGroup().addTo(map.value)
  clusterLayer.value = L.markerClusterGroup({
    chunkedLoading: true,
    showCoverageOnHover: false,
    maxClusterRadius: 45,
    animate: true,
    animateAddingMarkers: false,
    removeOutsideVisibleBounds: false,
  })
  map.value.addLayer(clusterLayer.value)

  mapResizeObserver.value = new ResizeObserver(() => {
    scheduleMapInvalidate()
  })
  if (mapElement.value) {
    mapResizeObserver.value.observe(mapElement.value)
  }

  map.value.on('zoomend', () => {
    if (clusterLayer.value) {
      clusterLayer.value.refreshClusters()
    }
  })

  scheduleMapInvalidate()

  updateSearchOverlay()

  fetchStations()
})

onUnmounted(() => {
  if (viewportMediaQuery) {
    viewportMediaQuery.removeEventListener('change', syncViewportMode)
  }
  if (citySearchTimer) {
    clearTimeout(citySearchTimer)
  }
  if (cityAbortController) {
    cityAbortController.abort()
  }
  if (mapResizeObserver.value) {
    mapResizeObserver.value.disconnect()
  }
  if (resizeRafId.value !== null) {
    cancelAnimationFrame(resizeRafId.value)
  }
  if (resizeTimeoutId.value !== null) {
    clearTimeout(resizeTimeoutId.value)
  }
  if (map.value) {
    map.value.remove()
  }
})
</script>

<template>
  <main class="app-root" :class="{ 'is-mobile': isMobileViewport }">
    
    <aside
      class="filters-panel"
      :class="{ 
        'is-open': !isMobileViewport || mobileFiltersOpen,
        'is-minimized': forceFiltersMinimization
      }"
    >
      <div class="panel-header">
        <div class="header-top-row">
          <div class="filters-copy">
            <h1>Mappa Carburanti</h1>
            <p class="subtitle">Distributori e prezzi aggiornati dalla fonte MASE/MIMIT.</p>
          </div>
          <button 
            v-if="!isMobileViewport"
            class="theme-toggle icon-btn ghost" 
            @click="isDarkTheme = !isDarkTheme" 
            :title="isDarkTheme ? 'Passa al tema chiaro' : 'Passa al tema scuro'"
          >
            <span class="material-symbols-rounded theme-toggle-icon" aria-hidden="true">
              {{ isDarkTheme ? 'light_mode' : 'dark_mode' }}
            </span>
          </button>
        </div>

        <div class="city-search-block">
          <label>
            Cerca citta
            <input
              v-model="citySearch"
              type="text"
              list="city-suggestions"
              placeholder="Es. Mantova"
              @change="applyCitySuggestion(citySearch)"
            />
            <datalist id="city-suggestions">
              <option v-for="city in citySuggestions" :key="city.key" :value="city.label" />
            </datalist>
            <small v-if="citySuggestionLoading" class="hint-text">Cerco suggerimenti...</small>
          </label>
        </div>
      </div>

      <div 
        class="filters-drawer" 
        ref="filtersPanelElement"
        :style="mobileFiltersPanelStyle"
      >
        <div class="filters-scroll-content">
          <div class="filters-body">
            <div class="filters-grid">
              <label>
                Latitudine
                <input v-model.number="userPosition.lat" type="number" step="0.000001" />
              </label>

              <label>
                Longitudine
                <input v-model.number="userPosition.lng" type="number" step="0.000001" />
              </label>

              <label>
                Raggio (km)
                <input v-model.number="radius" type="number" min="1" max="10" />
              </label>

              <label>
                Carburante
                <select v-model="selectedFuel">
                  <option value="">Tutti</option>
                  <option v-for="fuel in uniqueFuelNames" :key="fuel" :value="fuel">{{ fuel }}</option>
                </select>
              </label>

              <label>
                Tipo erogazione
                <select v-model="fuelMode">
                  <option value="all">Tutti</option>
                  <option value="self">Solo Self</option>
                  <option value="servito">Solo Servito</option>
                </select>
              </label>

              <label>
                Prezzo massimo (€)
                <input v-model="maxPrice" type="number" min="0" step="0.001" placeholder="es. 1.850" />
              </label>

              <label>
                Cerca nome / brand
                <input v-model="query" type="text" placeholder="ENI, Q8, IP..." />
              </label>
            </div>

            <div class="actions">
              <button @click="fetchStations" :disabled="loading">
                {{ loading ? 'Caricamento...' : 'Aggiorna dati' }}
              </button>
            </div>

            <p class="status">
              Distributori visibili: <strong>{{ visibleCount }}</strong>
            </p>
            <p v-if="errorMessage" class="error">{{ errorMessage }}</p>

            <div v-if="isMobileViewport" class="mobile-theme-toggle-row">
              <button
                class="theme-toggle icon-btn ghost"
                @click="isDarkTheme = !isDarkTheme"
                :title="isDarkTheme ? 'Passa al tema chiaro' : 'Passa al tema scuro'"
              >
                <span class="material-symbols-rounded theme-toggle-icon" aria-hidden="true">
                  {{ isDarkTheme ? 'light_mode' : 'dark_mode' }}
                </span>
              </button>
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

        <button 
          class="fab-location" 
          @click="useCurrentPosition" 
          title="Centra sulla mia posizione"
        >
          <span class="material-symbols-rounded" aria-hidden="true">my_location</span>
        </button>
      </div>
      <aside
        ref="resultsPanelElement"
        class="results-panel"
        :class="{ 'is-open': !isMobileViewport || mobileResultsOpen }"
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
            <h2>Risultati</h2>
            <label class="sort-label">
              Ordina per
              <select v-model="resultsSort">
                <option value="distance">Distanza</option>
                <option value="fuel-price">{{ selectedFuelSortLabel }}</option>
              </select>
            </label>
          </div>
        </div>

        <p class="results-subtitle">Clicca un elemento per aprire marker e popup.</p>
        <p class="results-count">
          Totale: <strong>{{ visibleCount }}</strong>
        </p>

        <ul class="results-list">
          <li v-for="item in resultItems" :key="item.id">
            <button class="result-item" @click="focusStation(item.id)">
              <div class="result-item-header">
                <div class="result-item-info">
                  <span class="result-title">{{ item.name }}</span>
                  <span class="result-meta">{{ item.brand }} · {{ formatDistance(item.distance) }} km</span>
                </div>
                <a 
                  v-if="item.raw.location?.lat"
                  :href="`https://www.google.com/maps/dir/?api=1&destination=${item.raw.location.lat},${item.raw.location.lng}`" 
                  target="_blank" 
                  class="maps-quick-btn"
                  @click.stop
                  title="Ottieni indicazioni stradali"
                >
                  <span class="material-symbols-rounded">directions_car</span>
                </a>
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
        </ul>
      </aside>
    </section>
  </main>
</template>

<style scoped>
@import url('https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@24,500,1,0');

:global(:root) {
  --app-bg: linear-gradient(130deg, #f9f4e8 0%, #f1f7ff 100%);
  --text-primary: #152126;
  --text-secondary: #45535a;
  --text-meta: #48605d;
  --text-price: #0f5b44;
  --text-muted: #6e7f7a;
  --border-color: rgb(0 0 0 / 0.1);
  --panel-bg: #fffbf3;
  --panel-bg-trans: rgb(255 251 243 / 0.94);
  --input-bg: #ffffff;
  --input-border: #bfd0cf;
  --primary: #1d6f56;
  --primary-light: #57a07d;
  --on-primary: #ffffff;
  --error: #b1261a;
  --card-bg: #ffffff;
  --card-border: #d6e4e0;
  --card-bg-hover: #f2fbf7;
  --chip-bg: #e9f6f1;
  --chip-border: #cae6dd;
  --chip-text: #15493c;
  --tooltip-bg: #102020;
  --tooltip-text: #fefefe;
  --grip-color: rgb(16 32 32 / 0.35);
  --popup-bg: #ffffff;
}

/* Palette Material Design 3 Dark Theme */
:global(html.theme-dark) {
  --app-bg: #121212;
  --text-primary: rgba(255, 255, 255, 0.87);
  --text-secondary: rgba(255, 255, 255, 0.60);
  --text-meta: rgba(255, 255, 255, 0.60);
  --text-price: #81c784; /* Verde desaturato MD */
  --text-muted: rgba(255, 255, 255, 0.38);
  --border-color: rgba(255, 255, 255, 0.12);
  --panel-bg: #1e1e1e; /* Superficie base scura */
  --panel-bg-trans: rgba(30, 30, 30, 0.94);
  --input-bg: #2c2c2c;
  --input-border: rgba(255, 255, 255, 0.24);
  --primary: #81c784;
  --primary-light: #a5d6a7;
  --on-primary: #121212;
  --error: #ef5350; /* Rosso desaturato MD */
  --card-bg: #1e1e1e;
  --card-border: rgba(255, 255, 255, 0.12);
  --card-bg-hover: #2c2c2c;
  --chip-bg: #2e3b38;
  --chip-border: rgba(255, 255, 255, 0.1);
  --chip-text: #a5d6a7;
  --tooltip-bg: #333333;
  --tooltip-text: #ffffff;
  --grip-color: rgba(255, 255, 255, 0.3);
  --popup-bg: #1e1e1e;
}

:global(html),
:global(body),
:global(#app) {
  margin: 0;
  width: 100%;
  height: 100%;
}

:global(.leaflet-tooltip) {
  border: none;
  border-radius: 999px;
  background: var(--tooltip-bg);
  color: var(--tooltip-text);
  font-weight: 700;
  padding: 4px 10px;
  box-shadow: 0 6px 18px rgb(0 0 0 / 0.22);
}

:global(.leaflet-popup-content-wrapper),
:global(.leaflet-popup-tip) {
  background: var(--popup-bg);
  color: var(--text-primary);
}

:global(.popup-card h3) {
  margin: 0;
  font-size: 1rem;
}

:global(.popup-card p) {
  margin: 4px 0 10px;
  color: var(--text-secondary);
  font-size: 0.82rem;
}

:global(.popup-row) {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.84rem;
  margin-bottom: 6px;
}

.app-root {
  display: grid;
  grid-template-columns: 340px 1fr;
  width: 100vw;
  height: 100vh;
  background: var(--app-bg);
  color: var(--text-primary);
  font-family: 'Manrope', 'Segoe UI', sans-serif;
}

.mobile-search-dock {
  display: none;
}

.filters-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--border-color);
  backdrop-filter: blur(6px);
  overflow: hidden;
}

.city-search-block {
  margin-bottom: 12px;
}

.filters-body {
  display: grid;
  gap: 14px;
}

.panel-header {
  display: block;
  padding: 18px 18px 0;
  flex-shrink: 0;
}

.filters-drawer {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: hidden;
  transform: none; /* Sicurezza per desktop */
}

.filters-scroll-content {
  padding: 0 18px 18px;
  overflow-y: auto;
  flex: 1;
}

.content-area {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: 1fr minmax(220px, 34vh);
}

.results-panel {
  overflow-y: auto;
  padding: 18px;
  border-top: 1px solid var(--border-color);
  backdrop-filter: blur(6px);
}

.panel-grip {
  display: none;
  align-items: center;
  justify-content: center;
  padding: 8px 0 14px;
  cursor: pointer;
  touch-action: manipulation;
}

.grip-bar {
  width: 44px;
  height: 5px;
  border-radius: 999px;
  background: var(--grip-color);
}

.header-top-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}

.theme-toggle {
  font-size: 1.2rem;
  padding: 6px 12px;
  border-radius: 12px;
}

.theme-toggle-icon {
  display: block;
  font-size: 1.35rem;
  line-height: 1;
  font-variation-settings:
    'FILL' 1,
    'wght' 500,
    'GRAD' 0,
    'opsz' 24;
}

.mobile-theme-toggle-row {
  display: flex;
  justify-content: flex-end;
}

h1 {
  margin: 0;
  font-size: 1.6rem;
}

h2 {
  margin: 0;
  font-size: 1.25rem;
}

.subtitle {
  margin: 6px 0 16px;
  color: var(--text-secondary);
}

.filters-grid {
  display: grid;
  gap: 10px;
}

.hint-text {
  color: var(--text-secondary);
  font-size: 0.78rem;
}

label {
  display: grid;
  gap: 6px;
  font-size: 0.88rem;
  font-weight: 600;
}

input,
select,
button {
  background: var(--input-bg);
  color: var(--text-primary);
  border: 1px solid var(--input-border);
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 0.95rem;
  font-family: inherit;
}

input:focus,
select:focus {
  outline: 2px solid var(--primary-light);
  border-color: transparent;
}

.check-label {
  grid-template-columns: auto 1fr;
  align-items: center;
}

.actions {
  margin-top: 14px;
  display: grid;
  gap: 8px;
}

button {
  background: var(--primary);
  color: var(--on-primary);
  font-weight: 700;
  cursor: pointer;
}

button:disabled {
  opacity: 0.72;
  cursor: progress;
}

button.ghost {
  background: transparent;
  color: var(--primary);
  border-color: var(--primary);
}

.status {
  margin-top: 14px;
}

.error {
  color: var(--error);
  font-weight: 600;
}

.results-subtitle {
  margin: 6px 0 8px;
  color: var(--text-secondary);
  font-size: 0.88rem;
}

.results-head {
  display: flex;
  justify-content: space-between;
  align-items: end;
  gap: 10px;
}

.sort-label {
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.results-count {
  margin: 0 0 10px;
  font-size: 0.9rem;
}

.results-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}

.result-item {
  width: 100%;
  text-align: left;
  display: grid;
  gap: 3px;
  background: var(--card-bg);
  color: var(--text-primary);
  border: 1px solid var(--card-border);
  border-radius: 12px;
  padding: 10px;
}

.result-item:hover {
  border-color: var(--primary);
  background: var(--card-bg-hover);
}

.result-title {
  font-weight: 800;
  font-size: 0.95rem;
}

.result-meta {
  font-size: 0.82rem;
  color: var(--text-meta);
}

.result-price {
  font-size: 0.92rem;
  font-weight: 700;
  color: var(--text-price);
}

.fuel-overview {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.fuel-chip {
  background: var(--chip-bg);
  border: 1px solid var(--chip-border);
  color: var(--chip-text);
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 0.76rem;
  font-weight: 700;
}

.muted {
  color: var(--text-muted);
}

.map-wrapper {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden; /* FONDAMENTALE: confina gli elementi al suo interno */
  z-index: 10;
}

.map-area {
  width: 100%;
  height: 100%;
  min-height: 0;
  z-index: 1; 
}

.fab-location {
  position: absolute;
  bottom: 30px; /* Alzato un po' per non coprire il logo Leaflet */
  right: 24px;
  z-index: 1000;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: var(--panel-bg);
  color: var(--primary);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  border: 1px solid var(--border-color);
  cursor: pointer;
  padding: 0;
  transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), background-color 0.2s;
}

.fab-location:hover {
  background: var(--card-bg-hover);
  transform: scale(1.05);
}

.fab-location .material-symbols-rounded {
  font-size: 24px;
}

@media (max-width: 960px) {
  .app-root {
    display: block;
    position: relative;
    width: 100vw;
    height: 100dvh;
    overflow: hidden;
  }

  .filters-panel {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    border: none;
    background: transparent;
    backdrop-filter: none;
    pointer-events: none; /* Lascia passare i clic sulla mappa... */
    overflow: visible;
    transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
    will-change: transform;
    z-index: 30; /* Z-index predefinito quando chiuso/inattivo */
  }

  .filters-panel.is-open {
    transform: translateY(0);
    z-index: 35;
  }

  .filters-panel.is-minimized {
    /* Spostiamo l'intero blocco (header + drawer chiuso) fuori dallo schermo */
    /* -110% è un valore di sicurezza per nascondere anche eventuali ombre */
    transform: translateY(-110%); 
    pointer-events: none; /* Sicurezza per non catturare tap per errore */
    z-index: 10; /* Molto più basso dei risultati */
  }

  /* Pulizia ombre/blur dell'header quando minimizzato */
  .filters-panel.is-minimized .panel-header {
    box-shadow: none;
    backdrop-filter: none;
  }

  .filters-copy {
    display: none;
  }

  .panel-header {
    pointer-events: auto;
    position: relative;
    z-index: 2;
    /* Usiamo un colore solido per nascondere il cassetto che ci scivola dietro.
       Questo elimina l'alone scuro della doppia trasparenza */
    background: var(--panel-bg);
    padding: 10px 16px 12px;
    /* RIMOSSO il box-shadow: era questo a creare l'effetto "taglio" visivo */
    box-shadow: none; 
  }

  .filters-drawer {
    pointer-events: auto;
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    z-index: 1;
    /* Colore solido identico all'header per una fusione invisibile */
    background: var(--panel-bg);
    border-radius: 0 0 24px 24px;
    /* Spostiamo l'ombra esclusivamente sul cassetto. 
       Anche da chiuso, sarà la maniglia a proiettare l'ombra per tutto il blocco */
    box-shadow: 0 14px 32px rgb(17 35 31 / 0.12);
    /* Aggiornato l'offset per lasciare visibili solo i 22px della nuova maniglia */
    transform: translateY(calc(-100% + 22px)); 
    will-change: transform;
    transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
    max-height: calc(100dvh - 120px);
  }

  .filters-panel.is-open .filters-drawer {
    transform: translateY(0);
  }

  .filters-scroll-content {
    padding: 12px 16px 16px;
  }

  .panel-grip-drawer {
    display: flex;
    align-items: center;
    justify-content: center;
    /* Ridotto il padding: 6px sopra + 5px di barra + 11px sotto = 22px esatti */
    padding: 6px 0 11px; 
    flex-shrink: 0;
    cursor: pointer;
  }

  .panel-header-top {
    padding-bottom: 10px;
  }

  .panel-header-bottom {
    padding-top: 2px;
    padding-bottom: 10px;
  }

  .panel-grip {
    display: flex;
    padding: 4px 0 10px;
  }

  .filters-body {
    flex: 1 1 auto;
    overflow-y: auto;
    padding-bottom: 6px;
  }

  .city-search-block {
    margin-bottom: 0;
  }

  .content-area {
    display: block;
    width: 100%;
    height: 100%;
  }

  .map-wrapper {
    position: absolute;
    inset: 0;
    z-index: 1;
  }

  .fab-location {
    /* 60px (altezza base cassetto risultati chiuso) + 24px di margine = 84px */
    bottom: 84px; 
    right: 16px;
    /* Su mobile l'ombra un po' più marcata aiuta la visibilità sulla mappa */
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.2); 
  }

  .results-panel {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 25;
    display: flex;
    flex-direction: column;
    height: calc(100dvh - 60px);
    max-height: calc(100dvh - 60px);
    padding: 12px 16px 16px;
    border-radius: 24px 24px 0 0;
    background: var(--panel-bg-trans);
    border-top: 1px solid var(--border-color);
    box-shadow: 0 -18px 40px rgb(17 35 31 / 0.14);
    overflow: hidden;
    transform: translateY(calc(100% - 60px));
    will-change: transform;
    transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
    z-index: 25;
  }

  .results-panel.is-open {
    transform: translateY(0);
  }

  .results-panel > .results-subtitle,
  .results-panel > .results-count {
    flex: 0 0 auto;
  }

  .results-panel .results-subtitle {
    display: none;
  }

  .results-panel .sort-label {
    font-size: 0.72rem;
  }

  .results-head {
    display: flex;
    align-items: end;
    justify-content: space-between;
    gap: 10px;
  }

  .results-list {
    flex: 1 1 auto;
    overflow-y: auto;
    padding-bottom: 8px;
  }

  .results-panel .results-count {
    margin: 0 0 10px;
  }

  .results-panel .results-subtitle {
    margin: 0 0 8px;
  }
}


/* btn redirect maps */
/* --- Stili per il pulsante nel Popup (Globali perché creati dinamicamente in Leaflet) --- */
:global(.maps-btn) {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 14px;
  padding: 8px;
  background: var(--primary);
  color: var(--on-primary) !important;
  text-decoration: none;
  border-radius: 8px;
  font-size: 0.85rem;
  font-weight: 700;
  transition: opacity 0.2s;
}
:global(.maps-btn:hover) {
  opacity: 0.9;
}
:global(.maps-btn .material-symbols-rounded) {
  font-size: 18px;
}

/* --- Stili per il pulsante rapido nelle Card --- */
.result-item-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  width: 100%;
  gap: 10px;
}

.result-item-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  text-align: left;
}

.maps-quick-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  background: var(--chip-bg);
  color: var(--primary);
  border: 1px solid var(--chip-border);
  border-radius: 50%;
  text-decoration: none;
  transition: all 0.2s;
}

.maps-quick-btn:hover {
  background: var(--primary);
  color: var(--on-primary);
  border-color: var(--primary);
  transform: scale(1.05);
}

.maps-quick-btn .material-symbols-rounded {
  font-size: 20px;
}
</style>
