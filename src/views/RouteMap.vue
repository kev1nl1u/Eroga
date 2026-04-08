<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet.markercluster'
import stationMarkerIconUrl from '../assets/marker-pin.svg' // Assicurati che il percorso sia corretto
import ThemeToggle from '../components/common/ThemeToggle.vue'
import MapsDirectionsButton from '../components/common/MapsDirectionsButton.vue'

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
          <ThemeToggle
            :dark="isDarkTheme"
            @toggle="isDarkTheme = !isDarkTheme"
          />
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