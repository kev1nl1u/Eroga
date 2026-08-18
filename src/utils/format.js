export function formatPrice(price) {
  return Number(price).toLocaleString('it-IT', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })
}

/** Distanza di una stazione dal punto di ricerca, senza unità (la mette la UI). */
export function formatDistance(distance) {
  return Number(distance).toLocaleString('it-IT', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** Lunghezza di un percorso: sotto i 10 km un decimale conta, sopra no. */
export function formatRouteDistance(km) {
  return `${km >= 10 ? Math.round(km) : km.toFixed(1)} km`
}
