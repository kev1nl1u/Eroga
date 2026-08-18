import L from 'leaflet'

const NEUTRAL_COLOR = '#1d6f56'

/** Verde (minimo) → giallo → rosso (massimo) sui prezzi effettivi della zona. */
export function priceColor(price, minPrice, maxPrice) {
  if (!Number.isFinite(price) || minPrice >= maxPrice) return NEUTRAL_COLOR
  const t = clamp01((price - minPrice) / (maxPrice - minPrice))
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

function clamp01(value) {
  return Math.max(0, Math.min(1, value))
}

const iconCache = new Map()

/** Le icone sono immutabili: la stessa tinta viene riusata su tutti i marker. */
export function coloredMarkerIcon(color) {
  const cached = iconCache.get(color)
  if (cached) return cached

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="40" viewBox="0 0 28 40"><path d="M14 0C6.27 0 0 6.27 0 14c0 7.73 14 26 14 26S28 21.73 28 14C28 6.27 21.73 0 14 0z" fill="${color}" stroke="rgba(0,0,0,0.28)" stroke-width="1.5"/><circle cx="14" cy="13" r="5" fill="white" opacity="0.88"/></svg>`
  const icon = L.divIcon({
    html: svg,
    className: '',
    iconSize: [28, 40],
    iconAnchor: [14, 40],
    popupAnchor: [0, -38],
    tooltipAnchor: [0, -32],
  })
  iconCache.set(color, icon)
  return icon
}

export function directionsLinkHtml(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return ''
  return `<a href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}" target="_blank" rel="noopener noreferrer" class="maps-btn"><span class="material-symbols-rounded">directions_car</span> Indicazioni</a>`
}

export { NEUTRAL_COLOR }
