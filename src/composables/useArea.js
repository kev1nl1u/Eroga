import { ref, shallowRef } from 'vue'
import { createAreaLoader } from '../lib/areaLoader'
import { stationsInPolygon } from '../lib/stations'

const MARGIN = 0.25

function grow({ west, south, east, north }, factor) {
  const dLat = (north - south) * factor
  const dLng = (east - west) * factor
  return { west: west - dLng, south: south - dLat, east: east + dLng, north: north + dLat }
}

/**
 * Area search: whatever the map shows is the search area. Stations slightly outside the view are
 * kept too, so a small pan reveals prices instantly instead of after a round trip.
 */
export function useArea() {
  const view = shallowRef(null)
  const stations = shallowRef([])
  const status = ref('idle') // idle | wide | loading | ready | error
  const error = ref('')
  /** Some cells in view failed but others loaded: the list is incomplete. */
  const partial = ref(false)
  let frame = 0

  const loader = createAreaLoader({
    fetchPolygon: (ring) => stationsInPolygon(ring),
    onChange({ error: failure } = {}) {
      if (failure) error.value = failure.message
      schedule()
    },
  })

  function schedule() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      refresh()
    })
  }

  function refresh() {
    if (!view.value || status.value === 'wide') return
    stations.value = loader.stationsIn(grow(view.value.bounds, MARGIN))
    // Failed cells stay failed until their retry window passes, whatever the last request was.
    const failed = loader.failedIn(view.value.bounds)
    partial.value = failed && stations.value.length > 0
    if (loader.loading) status.value = 'loading'
    else if (failed && !stations.value.length) status.value = 'error'
    else status.value = 'ready'
  }

  function setView(next) {
    view.value = next
    if (!loader.request(next.bounds)) {
      status.value = 'wide'
      stations.value = []
      partial.value = false
      return
    }
    status.value = loader.loading ? 'loading' : 'ready'
    refresh()
  }

  function reload() {
    loader.reset()
    if (view.value) setView(view.value)
  }

  return { view, stations, status, error, partial, setView, reload }
}
