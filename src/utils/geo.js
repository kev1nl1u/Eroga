export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function normalizedRadius(value, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return min
  return clamp(parsed, min, max)
}

const EARTH_RADIUS_KM = 6371

export function distanceKm(lat1, lon1, lat2, lon2) {
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return EARTH_RADIUS_KM * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

const KM_PER_DEGREE = 111

/**
 * Indice a griglia per il corridoio attorno a un percorso.
 *
 * Il test "questa stazione è entro N km dalla polilinea?" è O(punti percorso)
 * se fatto a forza bruta: su 200 km campionati a 100 m sono ~2000 confronti per
 * stazione. La griglia riduce i candidati a quelli delle 9 celle attorno al
 * punto, mantenendo identico il confronto finale (cos(lat) per punto).
 *
 * Le celle sono grandi almeno `radiusKm` in km sia in latitudine sia in
 * longitudine — la larghezza è calcolata alla latitudine più estrema del
 * percorso, dove un grado di longitudine è più corto — quindi il vicinato 3x3
 * contiene sempre tutti i punti entro il raggio.
 */
export function createCorridorIndex(points, radiusKm) {
  const cellLat = radiusKm / KM_PER_DEGREE
  let maxAbsLat = 0
  for (const [lat] of points) maxAbsLat = Math.max(maxAbsLat, Math.abs(lat))
  const cosMin = Math.max(Math.cos((maxAbsLat * Math.PI) / 180), 0.01)
  const cellLng = radiusKm / (KM_PER_DEGREE * cosMin)

  const cells = new Map()
  const keyOf = (latIndex, lngIndex) => `${latIndex}:${lngIndex}`

  for (const point of points) {
    const key = keyOf(Math.floor(point[0] / cellLat), Math.floor(point[1] / cellLng))
    const bucket = cells.get(key)
    if (bucket) bucket.push(point)
    else cells.set(key, [point])
  }

  const tolerance = radiusKm * radiusKm

  return {
    contains(lat, lng) {
      const latIndex = Math.floor(lat / cellLat)
      const lngIndex = Math.floor(lng / cellLng)

      for (let dLat = -1; dLat <= 1; dLat++) {
        for (let dLng = -1; dLng <= 1; dLng++) {
          const bucket = cells.get(keyOf(latIndex + dLat, lngIndex + dLng))
          if (!bucket) continue

          for (const [pointLat, pointLng] of bucket) {
            const cosLat = Math.cos((pointLat * Math.PI) / 180)
            const deltaLat = (lat - pointLat) * KM_PER_DEGREE
            const deltaLng = (lng - pointLng) * KM_PER_DEGREE * cosLat
            if (deltaLat * deltaLat + deltaLng * deltaLng <= tolerance) return true
          }
        }
      }
      return false
    },
  }
}
