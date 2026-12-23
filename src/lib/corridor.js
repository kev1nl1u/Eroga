import { corridorPolygons, createRouteIndex } from './geo'

/**
 * Stations within `radiusKm` of a route, each with its kilometre along the trip and its distance
 * from the road. Chunks are fetched a few at a time in travel order, and `onProgress` gets the
 * running result after each one so the map fills in from the start of the trip.
 */
export async function loadCorridor(
  coords,
  radiusKm,
  { fetchPolygon, signal, onProgress, concurrency = 4 },
) {
  const chunks = corridorPolygons(coords, radiusKm)
  const index = createRouteIndex(coords, Math.max(1, radiusKm))
  const found = new Map()
  let done = 0
  let failed = 0
  let next = 0

  async function worker() {
    while (next < chunks.length) {
      const chunk = chunks[next++]
      try {
        const stations = await fetchPolygon(chunk.ring, { signal })
        for (const station of stations) {
          if (found.has(station.id)) continue
          const hit = index.locate(station.lat, station.lng, radiusKm)
          if (hit) found.set(station.id, { station, along: hit.alongKm, off: hit.offKm })
        }
      } catch (error) {
        if (signal?.aborted) throw error
        failed++
      }
      done++
      signal?.throwIfAborted()
      onProgress?.({ done, total: chunks.length, hits: [...found.values()] })
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, worker))
  return { hits: [...found.values()], failed, chunks: chunks.length }
}
