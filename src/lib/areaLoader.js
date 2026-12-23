// Viewport-driven loading for the area search. The map is cut into fixed 0.1° cells; panning only
// asks for the cells that are missing or stale, merged into a few rectangles (the station API takes
// polygons), so a pan costs one or two requests and coming back costs none.

export const CELL_DEG = 0.1
/** Above this many square degrees the view is too wide to be useful (or cheap) to load. */
export const MAX_VIEW_DEG2 = 1.3
const TTL_MS = 10 * 60_000
const MAX_RECT_CELLS = 4
const PAD = 0.15

const cellIndex = (value) => Math.floor(value / CELL_DEG + 1e-9)
const cellKey = (i, j) => `${i}:${j}`

export function viewArea({ west, south, east, north }) {
  return Math.max(0, east - west) * Math.max(0, north - south)
}

/**
 * Groups cells into rectangles: horizontal runs per row first, then identical runs on consecutive
 * rows are stacked, both capped so no single request grows unbounded.
 */
export function mergeCells(cells, maxSide = MAX_RECT_CELLS) {
  const rows = new Map()
  for (const [i, j] of cells) {
    const row = rows.get(i)
    if (row) row.push(j)
    else rows.set(i, [j])
  }

  const runsByRow = new Map()
  for (const [i, cols] of rows) {
    cols.sort((a, b) => a - b)
    const runs = []
    let start = cols[0]
    let prev = cols[0]
    for (let k = 1; k <= cols.length; k++) {
      const col = cols[k]
      if (col === prev + 1 && col - start < maxSide) {
        prev = col
        continue
      }
      runs.push([start, prev])
      start = col
      prev = col
    }
    runsByRow.set(i, runs)
  }

  const rects = []
  const open = new Map()
  for (const i of [...runsByRow.keys()].sort((a, b) => a - b)) {
    const seen = new Set()
    for (const [j0, j1] of runsByRow.get(i)) {
      const id = `${j0}:${j1}`
      seen.add(id)
      const rect = open.get(id)
      if (rect && rect.i1 === i - 1 && i - rect.i0 < maxSide) {
        rect.i1 = i
      } else {
        if (rect) rects.push(rect)
        open.set(id, { i0: i, i1: i, j0, j1 })
      }
    }
    for (const [id, rect] of open) {
      if (!seen.has(id)) {
        rects.push(rect)
        open.delete(id)
      }
    }
  }
  rects.push(...open.values())
  return rects
}

export function createAreaLoader({ fetchPolygon, onChange, concurrency = 4 }) {
  /** @type {Map<string, {at: number, stations?: object[] | null, failed?: boolean}>} */
  const cells = new Map()
  const queue = []
  let running = 0

  function pump() {
    while (running < concurrency && queue.length) {
      const job = queue.shift()
      running++
      run(job).finally(() => {
        running--
        pump()
        onChange({ loading: running + queue.length > 0 })
      })
    }
  }

  async function run({ rect, keys }) {
    const lat0 = rect.i0 * CELL_DEG
    const lat1 = (rect.i1 + 1) * CELL_DEG
    const lng0 = rect.j0 * CELL_DEG
    const lng1 = (rect.j1 + 1) * CELL_DEG
    const ring = [
      [lat0, lng0],
      [lat1, lng0],
      [lat1, lng1],
      [lat0, lng1],
    ]
    try {
      const stations = await fetchPolygon(ring)
      const buckets = new Map(keys.map((key) => [key, []]))
      for (const station of stations) {
        const i = Math.min(rect.i1, Math.max(rect.i0, cellIndex(station.lat)))
        const j = Math.min(rect.j1, Math.max(rect.j0, cellIndex(station.lng)))
        buckets.get(cellKey(i, j))?.push(station)
      }
      const at = Date.now()
      for (const [key, list] of buckets) cells.set(key, { at, stations: list })
    } catch (error) {
      const at = Date.now()
      for (const key of keys) cells.set(key, { at, stations: null, failed: true })
      onChange({ error })
    }
  }

  return {
    /** Queue whatever the padded view is missing. Returns false when the view is too wide. */
    request(bounds) {
      if (viewArea(bounds) > MAX_VIEW_DEG2) return false

      // Jobs still waiting belong to a view the user already left: drop them and free their cells.
      for (const job of queue) {
        for (const key of job.keys) if (cells.get(key)?.stations === undefined) cells.delete(key)
      }
      queue.length = 0

      const padLat = (bounds.north - bounds.south) * PAD
      const padLng = (bounds.east - bounds.west) * PAD
      const i0 = cellIndex(bounds.south - padLat)
      const i1 = cellIndex(bounds.north + padLat)
      const j0 = cellIndex(bounds.west - padLng)
      const j1 = cellIndex(bounds.east + padLng)
      const now = Date.now()
      const missing = []
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const cell = cells.get(cellKey(i, j))
          const inFlight = cell && cell.stations === undefined
          const fresh = cell && now - cell.at < (cell.failed ? 15_000 : TTL_MS)
          if (!inFlight && !fresh) missing.push([i, j])
        }
      }

      for (const rect of mergeCells(missing)) {
        const keys = []
        for (let i = rect.i0; i <= rect.i1; i++) {
          for (let j = rect.j0; j <= rect.j1; j++) {
            const key = cellKey(i, j)
            keys.push(key)
            cells.set(key, { at: now })
          }
        }
        queue.push({ rect, keys })
      }
      // Closest to the center first: what the user is looking at fills in before the margins.
      const ci = (bounds.south + bounds.north) / 2 / CELL_DEG
      const cj = (bounds.west + bounds.east) / 2 / CELL_DEG
      const distance = ({ rect }) =>
        Math.hypot((rect.i0 + rect.i1 + 1) / 2 - ci, (rect.j0 + rect.j1 + 1) / 2 - cj)
      queue.sort((a, b) => distance(a) - distance(b))
      pump()
      onChange({ loading: running + queue.length > 0 })
      return true
    },

    /** Stations inside the bounds from whatever is cached, deduplicated. */
    stationsIn({ west, south, east, north }) {
      const out = []
      const seen = new Set()
      for (let i = cellIndex(south); i <= cellIndex(north); i++) {
        for (let j = cellIndex(west); j <= cellIndex(east); j++) {
          const list = cells.get(cellKey(i, j))?.stations
          if (!list) continue
          for (const station of list) {
            if (seen.has(station.id)) continue
            if (station.lat < south || station.lat > north) continue
            if (station.lng < west || station.lng > east) continue
            seen.add(station.id)
            out.push(station)
          }
        }
      }
      return out
    },

    /** Whether any cell inside the bounds failed its last load (and has not been retried yet). */
    failedIn({ west, south, east, north }) {
      for (let i = cellIndex(south); i <= cellIndex(north); i++) {
        for (let j = cellIndex(west); j <= cellIndex(east); j++) {
          if (cells.get(cellKey(i, j))?.failed) return true
        }
      }
      return false
    },

    get loading() {
      return running + queue.length > 0
    },

    /** Drops the cache so the next request reloads everything in view. */
    reset() {
      cells.clear()
      queue.length = 0
    },
  }
}
