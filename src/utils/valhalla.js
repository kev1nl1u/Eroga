const VALHALLA_URL = 'https://valhalla1.openstreetmap.de/route'

/** Valhalla encodes shapes as polyline with 6 decimals of precision. */
export function decodePolyline6(encoded) {
  const coordinates = []
  let index = 0
  let lat = 0
  let lng = 0

  while (index < encoded.length) {
    let result = 0
    let shift = 0
    let byte
    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    lat += result & 1 ? ~(result >> 1) : result >> 1

    result = 0
    shift = 0
    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    lng += result & 1 ? ~(result >> 1) : result >> 1

    coordinates.push([lat / 1e6, lng / 1e6])
  }

  return coordinates
}

function tripToRoute(trip) {
  const coordinates = []
  for (const leg of trip.legs ?? []) {
    const legCoordinates = decodePolyline6(leg.shape)
    // le tappe condividono il punto di giunzione fra due leg
    coordinates.push(...(coordinates.length ? legCoordinates.slice(1) : legCoordinates))
  }
  return {
    coordinates,
    distanceKm: trip.summary?.length ?? 0,
    durationMin: (trip.summary?.time ?? 0) / 60,
    hasToll: trip.summary?.has_toll ?? null,
  }
}

async function requestValhalla(points, { alternates = 0, avoidTolls = false } = {}) {
  const body = {
    locations: points.map((point) => ({ lat: point.lat, lon: point.lng })),
    costing: 'auto',
    directions_options: { units: 'kilometers' },
  }
  if (alternates > 0) body.alternates = alternates
  if (avoidTolls) body.costing_options = { auto: { use_tolls: 0 } }

  const res = await fetch(VALHALLA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error('Valhalla non disponibile')

  const data = await res.json()
  if (!data?.trip) throw new Error('Valhalla non ha restituito un percorso')

  return [data.trip, ...(data.alternates ?? []).map((alt) => alt.trip)].map(tripToRoute)
}

function isDuplicate(route, existing) {
  return existing.some(
    (other) =>
      Math.abs(other.distanceKm - route.distanceKm) < 0.5 &&
      Math.abs(other.durationMin - route.durationMin) < 1,
  )
}

/**
 * Percorsi alternativi con informazione sui pedaggi.
 * La richiesta "senza pedaggi" è separata perché Valhalla applica il costing a
 * tutte le alternative: senza di essa il percorso toll-free non compare mai
 * quando è molto più lento, che è esattamente il caso di Google Maps.
 */
export async function fetchRoutesWithTollInfo(points, { alternates = 2 } = {}) {
  const [mainResult, tollFreeResult] = await Promise.allSettled([
    requestValhalla(points, { alternates }),
    requestValhalla(points, { avoidTolls: true }),
  ])

  if (mainResult.status !== 'fulfilled') throw mainResult.reason
  const routes = [...mainResult.value]

  if (tollFreeResult.status === 'fulfilled') {
    const tollFree = tollFreeResult.value[0]
    if (tollFree && tollFree.hasToll === false && !isDuplicate(tollFree, routes)) {
      routes.push(tollFree)
    }
  }

  return routes
}
