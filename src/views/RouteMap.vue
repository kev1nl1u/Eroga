<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet.markercluster'
import stationMarkerIconUrl from '../assets/marker-pin.svg' // Assicurati che il percorso sia corretto

const API_URL = '/ospzApi/search/zone'
const MOBILE_BREAKPOINT = 960

// Mappa e layer
const mapElement = ref(null)
const map = ref(null)
const clusterLayer = ref(null)
const searchLayer = ref(null)
const lightTileLayer = ref(null)
const darkTileLayer = ref(null)
const activeTileLayer = ref(null)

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

// Stato Percorso (Nuovo)
const routeStartLabel = ref('')
const routeEndLabel = ref('')
const routeStart = ref(null) // { lat, lng }
const routeEnd = ref(null) // { lat, lng }
const routeCoordinates = ref([]) // Array di [lat, lng]
const activeSearchInput = ref('start') // 'start' o 'end'
const routeRadius = ref(2) // Default a 2km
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
const resultsSort = ref('fuel-price') // Default al prezzo per il viaggio

// Stato Suggerimenti Città
const citySearch = ref('') // Usato per triggerare la ricerca
const citySuggestions = ref([])
const citySuggestionLoading = ref(false)
let citySearchTimer = null
let cityAbortController = null
const CITY_SEARCH_DEBOUNCE_MS = 350

// --- UTILITY MATEMATICHE ---
function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

// Distanza Haversine per campionare il percorso
function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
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
// --- MOTORE DI ROUTING E FETCH ---
async function calculateRouteAndFetch() {
  if (!routeStart.value || !routeEnd.value) {
    errorMessage.value = "Seleziona sia partenza che destinazione dalle tendine."
    return
  }

  loading.value = true
  errorMessage.value = ''
  stations.value = []

  try {
    // 1. Ottieni il percorso da OSRM (lng,lat)
    const startStr = `${routeStart.value.lng},${routeStart.value.lat}`
    const endStr = `${routeEnd.value.lng},${routeEnd.value.lat}`
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${startStr};${endStr}?overview=full&geometries=geojson`

    const res = await fetch(osrmUrl)
    const data = await res.json()
    if (data.code !== 'Ok') throw new Error('Impossibile calcolare il percorso su strada.')

    // 2. Estrai coordinate e converti in [lat, lng] per Leaflet
    const coords = data.routes[0].geometry.coordinates
    routeCoordinates.value = coords.map(c => [c[1], c[0]])

    // 3. Campiona i punti (uno ogni ~15km per coprire con raggio 10km)
    const safeRadius = normalizedRadius(routeRadius.value)
    
    // Calcoliamo lo step dinamicamente (es. raggio 5km -> step 7.5km).
    // Usiamo max(2, ...) per evitare di fare troppe chiamate se l'utente mette raggio 1km su 500km di strada.
    const samplingStep = Math.max(2, safeRadius * 1.5)

    // 3. Campiona i punti dinamicamente per evitare "buchi" di ricerca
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
    // Aggiungi destinazione esatta
    const finalPt = routeCoordinates.value[routeCoordinates.value.length - 1]
    sampledPoints.push({ lat: finalPt[0], lng: finalPt[1] })

    // 4. Fetch multipla per bypassare i limiti del Database
    const allStationsMap = new Map() 

    const fetchPromises = sampledPoints.map(pt => 
      fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          points: [pt], 
          radius: safeRadius, // Usiamo il raggio scelto dall'utente
        }),
      })
      .then(r => r.ok ? r.json() : null)
      .catch(() => null)
    )

    // Aspettiamo che tutte le chiamate simultanee abbiano finito
    const responses = await Promise.all(fetchPromises)

    // Uniamo tutti i risultati scartando i doppioni
    responses.forEach(payload => {
      if (payload && payload.success && payload.results) {
        payload.results.forEach(station => {
          allStationsMap.set(station.id, station) 
        })
      }
    })

    // Salviamo i risultati finali per mostrarli nella UI
    stations.value = Array.from(allStationsMap.values())

    if (stations.value.length === 0) {
      throw new Error('Nessun distributore trovato lungo il percorso.')
    }

    // 5. Aggiorna mappa
    updateSearchOverlay()
    applyMarkers()

    // 6. Centra la mappa su tutto il viaggio
    if (map.value && routeCoordinates.value.length > 0) {
      const bounds = L.polyline(routeCoordinates.value).getBounds()
      map.value.fitBounds(bounds, { padding: [40, 40] })
    }

  } catch (err) {
    errorMessage.value = err.message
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
    
    // Disegna la linea del percorso
    const routeLine = L.polyline(routeCoordinates.value, {
      color: strokeColor,
      weight: 6,
      opacity: 0.6,
      dashArray: '10 10'
    })
    
    // Marker per Partenza e Arrivo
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

  // Chiediamo al cluster di espandersi per mostrare il marker (se raggruppato)
  clusterLayer.value.zoomToShowLayer(marker, () => {
    const point = marker.getLatLng()
    // Centriamo la mappa facendo uno zoom adeguato
    map.value.setView(point, Math.max(map.value.getZoom(), 14), { animate: true })
    // Apriamo il fumetto col prezzo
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
  }).sort((a, b) => a.lowestPrice - b.lowestPrice) // Ordina sempre dal più economico lungo il viaggio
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
  isMobileViewport.value = window.innerWidth <= MOBILE_BREAKPOINT
  window.addEventListener('resize', () => isMobileViewport.value = window.innerWidth <= MOBILE_BREAKPOINT)

  map.value = L.map(mapElement.value).setView([41.9028, 12.4964], 6) // Centro Italia default

  lightTileLayer.value = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png')
  darkTileLayer.value = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png')
  
  activeTileLayer.value = isDarkTheme.value ? darkTileLayer.value : lightTileLayer.value
  activeTileLayer.value.addTo(map.value)

  searchLayer.value = L.layerGroup().addTo(map.value)
  clusterLayer.value = L.markerClusterGroup({ chunkedLoading: true })
  map.value.addLayer(clusterLayer.value)
})

onUnmounted(() => {
  if (citySearchTimer) {
    clearTimeout(citySearchTimer)
  }
  if (cityAbortController) {
    cityAbortController.abort()
  }
  if (map.value) {
    map.value.remove()
  }
})
</script>

<template>
  <main class="app-root">
    <aside class="filters-panel">
      <div class="panel-header">
        <div class="header-top-row">
          <div class="filters-copy">
            <h1>Lungo il Percorso</h1>
            <p class="subtitle">Trova i distributori più economici sul tuo tragitto.</p>
          </div>
          <button class="theme-toggle icon-btn ghost" @click="isDarkTheme = !isDarkTheme">
             <span class="material-symbols-rounded">{{ isDarkTheme ? 'light_mode' : 'dark_mode' }}</span>
          </button>
        </div>
      </div>

      <div class="filters-drawer">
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
            
            <p v-if="errorMessage" class="error">{{ errorMessage }}</p>
          </div>
        </div>
      </div>
    </aside>

    <section class="content-area">
      <div class="map-wrapper">
        <section ref="mapElement" class="map-area" />
      </div>

      <aside class="results-panel">
        <div class="results-head">
          <h2>Risultati lungo il percorso</h2>
          <span class="results-count"><strong>{{ resultItems.length }}</strong> trovati</span>
        </div>
        <p class="results-subtitle">Ordinati automaticamente dal più economico.</p>

        <ul class="results-list">
          <li v-for="item in resultItems" :key="item.id">
             <button class="result-item" @click="focusStation(item.id)">
              <div class="result-item-header">
                <div class="result-item-info">
                  <span class="result-title">{{ item.name }}</span>
                  <span class="result-meta">{{ item.brand ?? 'n/d' }}</span>
                  <span class="result-price">A partire da: € {{ item.lowestPrice.toFixed(3) }}</span>
                </div>
                <a 
                  v-if="item.location?.lat"
                  :href="`https://www.google.com/maps/dir/?api=1&destination=${item.location.lat},${item.location.lng}`" 
                  target="_blank" 
                  class="maps-quick-btn"
                  @click.stop
                  title="Ottieni indicazioni stradali"
                >
                  <span class="material-symbols-rounded">directions_car</span>
                </a>
              </div>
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