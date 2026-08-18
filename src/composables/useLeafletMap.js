import { onMounted, onUnmounted, ref } from 'vue'
import L from 'leaflet'
import 'leaflet.markercluster'

const ITALY_CENTER = [41.9028, 12.4964]
const ITALY_ZOOM = 6
const INVALIDATE_DELAY_MS = 120

/**
 * Mappa Leaflet condivisa dalle due view: tile layer per tema, cluster dei
 * marker, layer libero per le geometrie di ricerca e gestione del resize.
 *
 * `invalidateSize` va richiamato quando il contenitore cambia dimensione (drawer
 * mobili, rotazione): lo pianifichiamo sul frame successivo e lo ripetiamo dopo
 * la transizione CSS, perché a metà animazione la dimensione non è ancora quella
 * finale.
 */
export function useLeafletMap(mapElement) {
  const map = ref(null)
  const clusterLayer = ref(null)
  const searchLayer = ref(null)

  let lightTileLayer = null
  let darkTileLayer = null
  let activeTileLayer = null
  let resizeObserver = null
  let resizeRafId = null
  let resizeTimeoutId = null
  let lastSize = { width: 0, height: 0 }

  function scheduleMapInvalidate() {
    if (!map.value || !mapElement.value) return

    const width = mapElement.value.clientWidth
    const height = mapElement.value.clientHeight
    if (width === lastSize.width && height === lastSize.height) return
    lastSize = { width, height }

    const invalidate = () => map.value?.invalidateSize({ pan: false, animate: false })

    if (resizeRafId !== null) cancelAnimationFrame(resizeRafId)
    resizeRafId = requestAnimationFrame(invalidate)

    if (resizeTimeoutId !== null) clearTimeout(resizeTimeoutId)
    resizeTimeoutId = setTimeout(invalidate, INVALIDATE_DELAY_MS)
  }

  function applyTheme(dark) {
    if (!map.value || !lightTileLayer || !darkTileLayer) return
    const next = dark ? darkTileLayer : lightTileLayer
    if (next === activeTileLayer) return
    if (activeTileLayer) map.value.removeLayer(activeTileLayer)
    next.addTo(map.value)
    activeTileLayer = next
  }

  onMounted(() => {
    map.value = L.map(mapElement.value, { preferCanvas: true, zoomAnimation: true }).setView(
      ITALY_CENTER,
      ITALY_ZOOM,
    )

    lightTileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    })
    darkTileLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 20,
      subdomains: 'abcd',
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    })

    searchLayer.value = L.layerGroup().addTo(map.value)
    clusterLayer.value = L.markerClusterGroup({
      chunkedLoading: true,
      showCoverageOnHover: false,
      maxClusterRadius: 45,
    })
    map.value.addLayer(clusterLayer.value)

    resizeObserver = new ResizeObserver(() => scheduleMapInvalidate())
    if (mapElement.value) resizeObserver.observe(mapElement.value)
  })

  onUnmounted(() => {
    resizeObserver?.disconnect()
    if (resizeRafId !== null) cancelAnimationFrame(resizeRafId)
    if (resizeTimeoutId !== null) clearTimeout(resizeTimeoutId)
    map.value?.remove()
  })

  return { map, clusterLayer, searchLayer, applyTheme, scheduleMapInvalidate }
}
