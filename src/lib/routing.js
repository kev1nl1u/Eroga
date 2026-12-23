const VALHALLA_URL = 'https://valhalla1.openstreetmap.de/route'
const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving'
const ALTERNATES = 2

export class RoutingError extends Error {}

/** Valhalla shapes are polylines at 1e-6 precision. */
export function decodePolyline6(encoded) {
  const coords = []
  let index = 0
  let lat = 0
  let lng = 0
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0
      let shift = 0
      let byte
      do {
        byte = encoded.charCodeAt(index++) - 63
        result |= (byte & 0x1f) << shift
        shift += 5
      } while (byte >= 0x20)
      const delta = result & 1 ? ~(result >> 1) : result >> 1
      if (axis === 0) lat += delta
      else lng += delta
    }
    coords.push([lat / 1e6, lng / 1e6])
  }
  return coords
}

function tripToRoute(trip) {
  const coords = []
  for (const leg of trip.legs ?? []) {
    const shape = decodePolyline6(leg.shape)
    // Consecutive legs share their junction point.
    for (let i = coords.length ? 1 : 0; i < shape.length; i++) coords.push(shape[i])
  }
  return {
    coords,
    km: trip.summary?.length ?? 0,
    minutes: (trip.summary?.time ?? 0) / 60,
    toll: trip.summary?.has_toll ?? null,
  }
}

async function valhalla(points, { alternates = 0, avoidTolls = false, signal }) {
  const body = {
    locations: points.map(({ lat, lng }) => ({ lat, lon: lng })),
    costing: 'auto',
    directions_type: 'none',
    units: 'kilometers',
  }
  if (alternates) body.alternates = alternates
  if (avoidTolls) body.costing_options = { auto: { use_tolls: 0 } }

  const response = await fetch(VALHALLA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.trip) {
    // 442/171-style codes: no road connects the points.
    if (data?.error_code) throw new RoutingError('Nessun percorso stradale tra questi punti')
    throw new Error('Valhalla non disponibile')
  }
  return [data.trip, ...(data.alternates ?? []).map((alt) => alt.trip)].map(tripToRoute)
}

async function osrm(points, { signal }) {
  const path = points.map(({ lat, lng }) => `${lng},${lat}`).join(';')
  const alternatives = points.length > 2 ? 'false' : String(ALTERNATES)
  const response = await fetch(
    `${OSRM_URL}/${path}?overview=full&geometries=geojson&alternatives=${alternatives}`,
    { signal },
  )
  const data = await response.json().catch(() => null)
  if (data?.code !== 'Ok' || !data.routes?.length) {
    throw new RoutingError('Impossibile calcolare il percorso')
  }
  return data.routes.map((route) => ({
    coords: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    km: route.distance / 1000,
    minutes: route.duration / 60,
    toll: null,
  }))
}

const sameRoute = (a, b) => Math.abs(a.km - b.km) < 0.5 && Math.abs(a.minutes - b.minutes) < 1

/**
 * Fastest route plus alternatives, with toll information. The toll-free variant is a separate
 * request because Valhalla applies its costing to every alternate: without it a toll-free road
 * never shows up when it is much slower, which is exactly when people ask for it.
 */
export async function fetchRoutes(points, { signal } = {}) {
  let routes
  try {
    const [main, tollFree] = await Promise.allSettled([
      valhalla(points, { alternates: points.length > 2 ? 0 : ALTERNATES, signal }),
      valhalla(points, { avoidTolls: true, signal }),
    ])
    if (main.status !== 'fulfilled') throw main.reason
    routes = main.value
    const free = tollFree.status === 'fulfilled' ? tollFree.value[0] : null
    if (free && free.toll === false && !routes.some((route) => sameRoute(route, free))) {
      routes.push(free)
    }
  } catch (error) {
    if (signal?.aborted || error instanceof RoutingError) throw error
    routes = await osrm(points, { signal })
  }
  return routes
    .filter((route) => route.coords.length > 1)
    .map((route, index) => ({ ...route, id: index }))
}
