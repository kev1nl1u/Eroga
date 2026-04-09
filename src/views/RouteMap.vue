<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet.markercluster'
import stationMarkerIconUrl from '../assets/marker-pin.svg'
import ThemeToggle from '../components/common/ThemeToggle.vue'
import MapsDirectionsButton from '../components/common/MapsDirectionsButton.vue'

const API_URL = '/ospzApi/search/zone'
const MOBILE_BREAKPOINT = 960

// Mappa e layer
const mapElement = ref(null)
const filtersPanelElement = ref(null)
const resultsPanelElement = ref(null)
const map = ref(null)
const clusterLayer = ref(null)
const searchLayer = ref(null)
const lightTileLayer = ref(null)
const darkTileLayer = ref(null)
const activeTileLayer = ref(null)

// Gestione ridimensionamento e swipe
const mapResizeObserver = ref(null)
const resizeRafId = ref(null)
const resizeTimeoutId = ref(null)
const lastMapSize = ref({ width: 0, height: 0 })

// Swipe state
const mobileFiltersOpen = ref(false)
const mobileResultsOpen = ref(false)
const mobileFiltersDragOffset = ref(null)
const mobileResultsDragOffset = ref(null)
const activePanelDrag = ref({ panel: null, startY: 0, baseOffset: 0, moved: false })
let viewportMediaQuery = null
let ignorePanelToggleUntil = { filters: 0, results: 0 }

// Tema
function getInitialThemePreference() {
  if (typeof window === 'undefined') return false
  const savedTheme = window.localStorage.getItem('theme')
  if (savedTheme === 'dark') return true
  if (savedTheme === 'light') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}
const isDarkTheme = ref(getInitialThemePreference())

// Stato UI e Dati
const loading = ref(false)
const errorMessage = ref('')
const isMobileViewport = ref(false)
const stations = ref([])
const markerByStationId = new Map()

// Stato Percorso
const routeStartLabel = ref('')
const routeEndLabel = ref('')
const routeStart = ref(null)
const routeEnd = ref(null)
const routeCoordinates = ref([])
const activeSearchInput = ref('start')
const routeRadius = ref(2)
const MIN_RADIUS_KM = 1
const MAX_RADIUS_KM = 10

function normalizedRadius(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return MIN_RADIUS_KM
  return Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, parsed))
}

// Filtri carburante
const selectedFuel = ref('')
const fuelMode = ref('all')
const maxPrice = ref('')
const resultsSort = ref('fuel-price')

// Stato Suggerimenti Città
const citySearch = ref('')
const citySuggestions = ref([])
const citySuggestionLoading = ref(false)
let citySearchTimer = null
let cityAbortController = null
const CITY_SEARCH_DEBOUNCE_MS = 350

// --- UTILITY MATEMATICHE ---
function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
}

// --- LOGICA PANNELLI MOBILE (SWIPE) ---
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
  const drawerHeight = drawer.offsetHeight
  const grip = drawer.querySelector('.panel-grip-drawer')
  const gripHeight = grip ? grip.offsetHeight : 22
  return -(drawerHeight - gripHeight)
}

function resultsClosedOffset() {
  const panelHeight = resultsPanelElement.value?.offsetHeight ?? 0
  return Math.max(0, panelHeight - 60)
}

function syncViewportMode() {
  const nextIsMobile = viewportMediaQuery ? viewportMediaQuery.matches : window.innerWidth <= MOBILE_BREAKPOINT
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
  if (!isMobileViewport.value) return
  const touch = event.touches?.[0]
  if (!touch) return

  const baseOffset = panel === 'filters'
    ? (mobileFiltersOpen.value ? 0 : filtersClosedOffset())
    : (mobileResultsOpen.value ? 0 : resultsClosedOffset())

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
  const hasMoved = dragState.moved || Math.abs(deltaY) > 2
  activePanelDrag.value = { ...dragState, moved: hasMoved }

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
  if (!dragState.panel || dragState.panel !== panel) return

  if (panel === 'filters') {
    const minOffset = filtersClosedOffset()
    const finalOffset = mobileFiltersDragOffset.value ?? dragState.baseOffset
    mobileFiltersOpen.value = finalOffset > minOffset / 2
    mobileFiltersDragOffset.value = null
    if (mobileFiltersOpen.value) {
      mobileResultsOpen.value = false
      mobileResultsDragOffset.value = null
    }
  } else {
    const maxOffset = resultsClosedOffset()
    const finalOffset = mobileResultsDragOffset.value ?? dragState.baseOffset
    mobileResultsOpen.value = finalOffset < maxOffset / 2
    mobileResultsDragOffset.value = null
    if (mobileResultsOpen.value) {
      mobileFiltersOpen.value = false
      mobileFiltersDragOffset.value = null
    }
  }

  if (dragState.moved) {
    ignorePanelToggleUntil = { ...ignorePanelToggleUntil, [panel]: Date.now() + 250 }
  }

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
    return
  }

  mobileResultsOpen.value = !mobileResultsOpen.value
  mobileResultsDragOffset.value = null
  if (mobileResultsOpen.value) {
    mobileFiltersOpen.value = false
    mobileFiltersDragOffset.value = null
  }
}

function scheduleMapInvalidate() {
  if (!map.value || !mapElement.value) return

  const currentWidth = mapElement.value.clientWidth
  const currentHeight = mapElement.value.clientHeight
  const hasSizeChanged = currentWidth !== lastMapSize.value.width || currentHeight !== lastMapSize.value.height

  if (!hasSizeChanged) return

  lastMapSize.value = { width: currentWidth, height: currentHeight }

  if (resizeRafId.value !== null) cancelAnimationFrame(resizeRafId.value)
  resizeRafId.value = requestAnimationFrame(() => {
    if (map.value) map.value.invalidateSize({ pan: false, animate: false })
  })

  if (resizeTimeoutId.value !== null) clearTimeout(resizeTimeoutId.value)
  resizeTimeoutId.value = setTimeout(() => {
    if (map.value) map.value.invalidateSize({ pan: false, animate: false })
  }, 120)
}


// --- LOGICA SUGGERIMENTI CITTÀ ---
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
      format: 'jsonv2', limit: '8', countrycodes: 'it', addressdetails: '1', city: trimmedText,
    })
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, { signal: cityAbortController.signal })
    const data = await res.json()
    
    citySuggestions.value = data.map((item) => ({
      key: item.place_id,
      label: item.display_name,
      lat: Number(item.lat),
      lng: Number(item.lon),
    })).filter(i => Number.isFinite(i.lat))
  } catch (err) {
    if (err?.name !== 'AbortError') citySuggestions.value = []
  } finally {
    citySuggestionLoading.value = false
  }
}

function applyCitySuggestion(selectedLabel) {
  const matched = citySuggestions.value.find((item) => item.label === selectedLabel)
  if (!matched) return

  if (activeSearchInput.value === 'start') {
    routeStart.value = { lat: matched.lat, lng: matched.lng }
    routeStartLabel.value = matched.label
  } else {
    routeEnd.value = { lat: matched.lat, lng: matched.lng }
    routeEndLabel.value = matched.label
  }
}

// --- MOTORE DI ROUTING E FETCH ---
async function calculateRouteAndFetch() {
  if (!routeStart.value || !routeEnd.value) {
    errorMessage.value = "Seleziona sia partenza che destinazione dalle tendine."
    return
  }

  loading.value = true
  errorMessage.value = ''
  stations.value = []

  // Su mobile, quando avviamo la ricerca minimizziamo il pannello dei filtri 
  // per mostrare il percorso sulla mappa, così l'utente sa che l'app sta caricando.
  if (isMobileViewport.value) {
    mobileFiltersOpen.value = false
    mobileFiltersDragOffset.value = null
  }

  try {
    const startStr = `${routeStart.value.lng},${routeStart.value.lat}`
    const endStr = `${routeEnd.value.lng},${routeEnd.value.lat}`
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${startStr};${endStr}?overview=full&geometries=geojson`

    const res = await fetch(osrmUrl)
    const data = await res.json()
    if (data.code !== 'Ok') throw new Error('Impossibile calcolare il percorso su strada.')

    const coords = data.routes[0].geometry.coordinates
    routeCoordinates.value = coords.map(c => [c[1], c[0]])

    const safeRadius = normalizedRadius(routeRadius.value)
    const samplingStep = Math.max(2, safeRadius * 1.5)

    const sampledPoints = []
    let lastPoint = routeCoordinates.value[0]
    sampledPoints.push({ lat: lastPoint[0], lng: lastPoint[1] })

    for (let i = 1; i < routeCoordinates.value.length; i++) {
      const pt = routeCoordinates.value[i]
      const dist = distanceKm(lastPoint[0], lastPoint[1], pt[0], pt[1])
      if (dist >= samplingStep) { 
        sampledPoints.push({ lat: pt[0], lng: pt[1] })
        lastPoint = pt
      }
    }
    const finalPt = routeCoordinates.value[routeCoordinates.value.length - 1]
    sampledPoints.push({ lat: finalPt[0], lng: finalPt[1] })

    const allStationsMap = new Map() 

    const fetchPromises = sampledPoints.map(pt => 
      fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          points: [pt], 
          radius: safeRadius, 
        }),
      })
      .then(r => r.ok ? r.json() : null)
      .catch(() => null)
    )

    const responses = await Promise.all(fetchPromises)

    responses.forEach(payload => {
      if (payload && payload.success && payload.results) {
        payload.results.forEach(station => {
          allStationsMap.set(station.id, station) 
        })
      }
    })

    stations.value = Array.from(allStationsMap.values())

    if (stations.value.length === 0) {
      throw new Error('Nessun distributore trovato lungo il percorso.')
    }

    updateSearchOverlay()
    applyMarkers()

    if (map.value && routeCoordinates.value.length > 0) {
      const bounds = L.polyline(routeCoordinates.value).getBounds()
      map.value.fitBounds(bounds, { padding: [40, 40] })
    }
    
    // Una volta trovati i risultati, su mobile apriamo il pannello risultati in basso
    if (isMobileViewport.value) {
      mobileResultsOpen.value = true
    }

  } catch (err) {
    errorMessage.value = err.message
    // In caso di errore, riapriamo i filtri su mobile per far vedere il messaggio
    if (isMobileViewport.value) {
       mobileFiltersOpen.value = true
    }
  } finally {
    loading.value = false
  }
}

// --- LOGICA MAPPA E MARKER ---
function updateSearchOverlay() {
  if (!searchLayer.value) return
  searchLayer.value.clearLayers()

  if (routeCoordinates.value.length > 0) {
    const strokeColor = isDarkTheme.value ? '#81c784' : '#1d6f56'
    
    const routeLine = L.polyline(routeCoordinates.value, {
      color: strokeColor,
      weight: 6,
      opacity: 0.6,
      dashArray: '10 10'
    })
    
    const startPoint = routeCoordinates.value[0]
    const endPoint = routeCoordinates.value[routeCoordinates.value.length - 1]
    
    const startMarker = L.circleMarker(startPoint, { radius: 6, color: '#111', fillColor: '#fff', fillOpacity: 1, weight: 3 })
    const endMarker = L.circleMarker(endPoint, { radius: 6, color: '#111', fillColor: strokeColor, fillOpacity: 1, weight: 3 })

    searchLayer.value.addLayer(routeLine)
    searchLayer.value.addLayer(startMarker)
    searchLayer.value.addLayer(endMarker)
  }
}

const stationMarkerIcon = L.icon({
  iconUrl: stationMarkerIconUrl, iconSize: [36, 52], iconAnchor: [18, 50], popupAnchor: [0, -40]
})

function fuelMatchesMode(fuel) {
  if (fuelMode.value === 'self') return !!fuel.isSelf
  if (fuelMode.value === 'servito') return !fuel.isSelf
  return true
}

const filteredStations = computed(() => {
  const max = Number(maxPrice.value)
  const hasMax = Number.isFinite(max) && max > 0

  return stations.value.filter((station) => {
    const matchingFuel = (station.fuels ?? []).filter((fuel) => {
      if (selectedFuel.value && fuel.name !== selectedFuel.value) return false
      if (!fuelMatchesMode(fuel)) return false
      if (hasMax && Number(fuel.price) > max) return false
      return true
    })
    return matchingFuel.length > 0
  })
})

function applyMarkers() {
  if (!clusterLayer.value) return
  
  clusterLayer.value.clearLayers()
  markerByStationId.clear() 

  for (const station of filteredStations.value) {
    if (!station.location?.lat || !station.location?.lng) continue
    
    const marker = L.marker([station.location.lat, station.location.lng], { icon: stationMarkerIcon })
    
    const fuelsHtml = (station.fuels || [])
      .filter(f => fuelMatchesMode(f))
      .map(f => `<div class="popup-row"><span>${f.name} (${f.isSelf ? 'Self' : 'Servito'})</span><strong>€ ${Number(f.price).toFixed(3)}</strong></div>`)
      .join('')
      
    const mapsLink = `<a href="https://www.google.com/maps/dir/?api=1&destination=${station.location.lat},${station.location.lng}" target="_blank" rel="noopener noreferrer" class="maps-btn"><span class="material-symbols-rounded">directions_car</span> Indicazioni</a>`

    marker.bindPopup(`<div class="popup-card"><h3>${station.name}</h3><p>${station.brand ?? 'n/d'}</p><div>${fuelsHtml}</div>${mapsLink}</div>`)
    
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

const resultItems = computed(() => {
  return filteredStations.value.map(station => {
    const prices = (station.fuels ?? [])
      .filter(f => fuelMatchesMode(f) && (!selectedFuel.value || f.name === selectedFuel.value))
      .map(f => Number(f.price))
    
    return {
      ...station,
      lowestPrice: prices.length > 0 ? Math.min(...prices) : Number.POSITIVE_INFINITY
    }
  }).sort((a, b) => a.lowestPrice - b.lowestPrice) 
})

const uniqueFuelNames = computed(() => {
  const names = new Set()
  stations.value.forEach(s => (s.fuels ?? []).forEach(f => names.add(f.name)))
  return [...names].sort()
})

// Watchers
watch(isDarkTheme, (dark) => {
  localStorage.setItem('theme', dark ? 'dark' : 'light')
  document.documentElement.classList.toggle('theme-dark', dark)
  if (map.value && lightTileLayer.value && darkTileLayer.value) {
    const nextLayer = dark ? darkTileLayer.value : lightTileLayer.value
    if (activeTileLayer.value) map.value.removeLayer(activeTileLayer.value)
    nextLayer.addTo(map.value)
    activeTileLayer.value = nextLayer
  }
}, { immediate: true })

function scheduleCitySuggestions(searchText) {
  if (citySearchTimer) {
    clearTimeout(citySearchTimer)
  }

  citySearchTimer = setTimeout(() => {
    fetchCitySuggestions(searchText)
  }, CITY_SEARCH_DEBOUNCE_MS)
}

watch(routeStartLabel, (val) => {
  activeSearchInput.value = 'start'
  scheduleCitySuggestions(val)
})

watch(routeEndLabel, (val) => {
  activeSearchInput.value = 'end'
  scheduleCitySuggestions(val)
})
watch(filteredStations, applyMarkers)

onMounted(() => {
  viewportMediaQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)
  syncViewportMode()
  viewportMediaQuery.addEventListener('change', syncViewportMode)

  map.value = L.map(mapElement.value).setView([41.9028, 12.4964], 6) // Centro Italia default

  lightTileLayer.value = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png')
  darkTileLayer.value = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png')
  
  activeTileLayer.value = isDarkTheme.value ? darkTileLayer.value : lightTileLayer.value
  activeTileLayer.value.addTo(map.value)

  searchLayer.value = L.layerGroup().addTo(map.value)
  clusterLayer.value = L.markerClusterGroup({ chunkedLoading: true })
  map.value.addLayer(clusterLayer.value)

  mapResizeObserver.value = new ResizeObserver(() => scheduleMapInvalidate())
  if (mapElement.value) mapResizeObserver.value.observe(mapElement.value)
})

onUnmounted(() => {
  if (viewportMediaQuery) viewportMediaQuery.removeEventListener('change', syncViewportMode)
  if (citySearchTimer) clearTimeout(citySearchTimer)
  if (cityAbortController) cityAbortController.abort()
  if (mapResizeObserver.value) mapResizeObserver.value.disconnect()
  if (resizeRafId.value !== null) cancelAnimationFrame(resizeRafId.value)
  if (resizeTimeoutId.value !== null) clearTimeout(resizeTimeoutId.value)
  if (map.value) map.value.remove()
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
            <h1>Lungo il Percorso</h1>
            <p class="subtitle">Trova i distributori più economici sul tuo tragitto.</p>
          </div>
          <ThemeToggle
            v-if="!isMobileViewport"
            :dark="isDarkTheme"
            @toggle="isDarkTheme = !isDarkTheme"
          />
        </div>
      </div>

      <div 
        class="filters-drawer"
        ref="filtersPanelElement"
        :style="mobileFiltersPanelStyle"
      >
        <div class="filters-scroll-content">
          <div class="filters-body">
            
            <div class="filters-grid route-block">
              <label>
                Da (Partenza)
                <input 
                  v-model="routeStartLabel" 
                  @focus="activeSearchInput = 'start'" 
                  @change="applyCitySuggestion(routeStartLabel)"
                  type="text" 
                  list="city-suggestions" 
                  placeholder="Città di partenza..." 
                />
              </label>
              <label>
                A (Destinazione)
                <input 
                  v-model="routeEndLabel" 
                  @focus="activeSearchInput = 'end'" 
                  @change="applyCitySuggestion(routeEndLabel)"
                  type="text" 
                  list="city-suggestions" 
                  placeholder="Città di destinazione..." 
                />
              </label>
              <datalist id="city-suggestions">
                <option v-for="city in citySuggestions" :key="city.key" :value="city.label" />
              </datalist>
            </div>

            <hr class="divider" />

            <div class="filters-grid">
              
              <label>
                Deviazione massima (km)
                <input v-model.number="routeRadius" type="number" min="1" max="10" title="Massimo 10km dal percorso" />
              </label>

              <label>
                Carburante
                <select v-model="selectedFuel">
                  <option value="">Tutti i carburanti</option>
                  <option v-for="fuel in uniqueFuelNames" :key="fuel" :value="fuel">{{ fuel }}</option>
                </select>
              </label>

              <label>
                Tipo erogazione
                <select v-model="fuelMode">
                  <option value="all">Indifferente</option>
                  <option value="self">Solo Self</option>
                  <option value="servito">Solo Servito</option>
                </select>
              </label>

              <label>
                Prezzo massimo (€)
                <input v-model="maxPrice" type="number" step="0.001" placeholder="es. 1.850" />
              </label>
            </div>

            <div class="actions">
              <button @click="calculateRouteAndFetch" :disabled="loading" class="primary-btn">
                <span class="material-symbols-rounded">route</span>
                {{ loading ? 'Calcolo percorso in corso...' : 'Trova distributori sul percorso' }}
              </button>
            </div>

            <div class="actions">
              <RouterLink to="/map" class="btn-link">
                <span class="material-symbols-rounded btn-link-icon">map</span>
                <span class="btn-link-copy">
                  <strong>Mostra mappa</strong>
                  <small>Visualizza tutti i distributori su mappa interattiva</small>
                </span>
                <span class="material-symbols-rounded btn-link-arrow">arrow_forward</span>
              </RouterLink>
            </div>

            <p v-if="errorMessage" class="error">{{ errorMessage }}</p>

            <div v-if="isMobileViewport" class="mobile-theme-toggle-row">
              <ThemeToggle
                :dark="isDarkTheme"
                @toggle="isDarkTheme = !isDarkTheme"
              />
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
      </div>

      <aside 
        ref="resultsPanelElement"
        class="results-panel"
        :class="{ 
          'is-open': !isMobileViewport || mobileResultsOpen,
          'is-minimized': forceResultsMinimization 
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
            <div>
              <h2>Risultati lungo il percorso</h2>
              <p class="results-subtitle">Ordinati automaticamente dal più economico.</p>
              <span class="results-count"><strong>{{ resultItems.length }}</strong> trovati</span>
            </div>
          </div>
        </div>

        <ul class="results-list">
          <li v-for="item in resultItems" :key="item.id">
             <button class="result-item" @click="focusStation(item.id)">
              <div class="result-item-header">
                <div class="result-item-info">
                  <span class="result-title">{{ item.name }}</span>
                  <span class="result-meta">{{ item.brand ?? 'n/d' }}</span>
                  <span class="result-price">A partire da: € {{ item.lowestPrice.toFixed(3) }}</span>
                </div>
                <MapsDirectionsButton
                  v-if="item.location?.lat"
                  :lat="item.location.lat"
                  :lng="item.location.lng"
                />
              </div>
            </button>
          </li>
        </ul>
      </aside>
    </section>
  </main>
</template>

<style scoped>
@import '../assets/styles/map-shared.css';

.route-block {
  background: var(--card-bg-hover);
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--border-color);
}

.divider {
  border: 0;
  height: 1px;
  background: var(--border-color);
  margin: 8px 0;
}

.primary-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 1.05rem;
  padding: 12px;
}
</style>