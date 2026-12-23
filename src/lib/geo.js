// Geometry on a sphere, done the cheap way: everything that only needs to be right at the scale of a
// few dozen km runs on a local equirectangular projection (x/y in km), which is far below the
// precision of the station coordinates themselves.

export const EARTH_RADIUS_KM = 6371.0088
export const KM_PER_DEG = (EARTH_RADIUS_KM * Math.PI) / 180
const RAD = Math.PI / 180

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = (lat2 - lat1) * RAD
  const dLng = (lng2 - lng1) * RAD
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** Local planar projection around a reference latitude: [lat, lng] <-> [x, y] in km. */
export function projector(lat0, lng0 = 0) {
  const kx = KM_PER_DEG * Math.cos(lat0 * RAD)
  const ky = KM_PER_DEG
  return {
    toXY: (lat, lng) => [(lng - lng0) * kx, (lat - lat0) * ky],
    toLatLng: (x, y) => [lat0 + y / ky, lng0 + x / kx],
  }
}

/** Cumulative length in km at every vertex of a [lat, lng] polyline. */
export function cumulativeKm(coords) {
  const out = new Float64Array(coords.length)
  for (let i = 1; i < coords.length; i++) {
    const [aLat, aLng] = coords[i - 1]
    const [bLat, bLng] = coords[i]
    out[i] = out[i - 1] + haversineKm(aLat, aLng, bLat, bLng)
  }
  return out
}

/**
 * Douglas-Peucker on a [lat, lng] polyline, iterative (long routes would blow the stack).
 * Returns the indices of the kept vertices, first and last always included.
 */
export function simplifyIndices(coords, toleranceKm) {
  const n = coords.length
  if (n <= 2) return coords.map((_, i) => i)

  let latSum = 0
  for (const [lat] of coords) latSum += lat
  const { toXY } = projector(latSum / n)
  const pts = coords.map(([lat, lng]) => toXY(lat, lng))

  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const tol2 = toleranceKm * toleranceKm
  const stack = [[0, n - 1]]

  while (stack.length) {
    const [first, last] = stack.pop()
    let maxDist = -1
    let index = -1
    const [ax, ay] = pts[first]
    const [bx, by] = pts[last]
    for (let i = first + 1; i < last; i++) {
      const d = segmentDist2(pts[i][0], pts[i][1], ax, ay, bx, by)
      if (d > maxDist) {
        maxDist = d
        index = i
      }
    }
    if (maxDist > tol2) {
      keep[index] = 1
      stack.push([first, index], [index, last])
    }
  }

  const out = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i)
  return out
}

/** Squared distance from point P to segment AB, all planar. */
export function segmentDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = t < 0 ? 0 : t > 1 ? 1 : t
  const ex = ax + t * dx - px
  const ey = ay + t * dy - py
  return ex * ex + ey * ey
}

/** Monotone-chain convex hull of planar points; counter-clockwise, no repeated first point. */
export function convexHull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (pts.length <= 2) {
    return pts.length === 2 && pts[0][0] === pts[1][0] && pts[0][1] === pts[1][1] ? [pts[0]] : pts
  }
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  const hull = lower.concat(upper)
  return hull.length ? hull : [pts[0]]
}

export function polygonArea(ring) {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1])
  }
  return Math.abs(sum) / 2
}

export function polygonPerimeter(ring) {
  if (ring.length < 2) return 0
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += Math.hypot(ring[i][0] - ring[j][0], ring[i][1] - ring[j][1])
  }
  return sum
}

/**
 * Minkowski sum of a convex CCW ring with a disc of radius r: every corner gets a rounded cap.
 * Arc vertices sit on the circumscribed polygon (r / cos(step / 2)), so the result always
 * contains the true buffer — a polygon search must never clip the edge of the corridor.
 */
export function bufferConvex(hull, r, maxStepDeg = 30) {
  const n = hull.length
  const step = (maxStepDeg * Math.PI) / 180

  if (n === 1) {
    const [cx, cy] = hull[0]
    const count = Math.ceil((2 * Math.PI) / step)
    const radius = r / Math.cos(Math.PI / count)
    return Array.from({ length: count }, (_, i) => {
      const angle = (2 * Math.PI * i) / count
      return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]
    })
  }

  // Outward normal of a CCW edge a->b is (dy, -dx).
  const edgeAngle = (a, b) => Math.atan2(-(b[0] - a[0]), b[1] - a[1])
  const out = []
  for (let i = 0; i < n; i++) {
    const prev = hull[(i - 1 + n) % n]
    const curr = hull[i]
    const next = hull[(i + 1) % n]
    const from = edgeAngle(prev, curr)
    let to = edgeAngle(curr, next)
    while (to < from) to += 2 * Math.PI
    // A two-point hull turns by half a circle at each end.
    if (to - from < 1e-9 && n === 2) to = from + Math.PI
    const sweep = to - from
    const count = Math.max(1, Math.ceil(sweep / step))
    const radius = r / Math.cos(sweep / count / 2)
    for (let k = 0; k <= count; k++) {
      // The two ends of each arc lie on the edge offsets: plain radius, no circumscribing needed.
      const angle = from + (sweep * k) / count
      const rr = k === 0 || k === count ? r : radius
      out.push([curr[0] + rr * Math.cos(angle), curr[1] + rr * Math.sin(angle)])
    }
  }
  return out
}

/**
 * Splits a route into convex polygons that together cover every point within `radiusKm` of it.
 *
 * The station API accepts a polygon, so a 600 km trip costs a handful of requests instead of one per
 * kilometre. Each chunk is the convex hull of a stretch of road grown by the radius; a stretch keeps
 * growing while its hull stays close to the true corridor area (so a hairpin or a ring road gets cut
 * short instead of dragging in a whole valley of stations we would discard).
 */
export function corridorPolygons(coords, radiusKm, options = {}) {
  const {
    maxChunkKm = 60,
    excessRatio = 1.5,
    minExcessKm2 = 30,
    simplifyKm = Math.min(0.08, radiusKm / 4),
  } = options
  if (!coords.length) return []

  const idx = simplifyIndices(coords, simplifyKm)
  const cum = cumulativeKm(coords)
  const pad = radiusKm + simplifyKm + 0.05

  const last = idx.length - 1
  const chunks = []
  let start = 0

  do {
    const { toXY, toLatLng } = projector(coords[idx[start]][0], coords[idx[start]][1])
    const hullOf = (end) => {
      const pts = []
      for (let k = start; k <= end; k++) pts.push(toXY(coords[idx[k]][0], coords[idx[k]][1]))
      return convexHull(pts)
    }
    const fits = (end) => {
      const lengthKm = cum[idx[end]] - cum[idx[start]]
      // A single segment always fits: after simplification it is a straight line, the ideal case.
      if (end - start > 1 && lengthKm > maxChunkKm) return false
      const hull = hullOf(end)
      const excess = polygonArea(hull) + polygonPerimeter(hull) * pad - 2 * lengthKm * pad
      return excess <= Math.max(minExcessKm2, excessRatio * 2 * lengthKm * pad)
    }

    // Furthest end that still fits: gallop forward, then bisect the last gap.
    let good = Math.min(start + 1, last)
    let stride = 1
    let probe = good + stride
    while (probe <= last && fits(probe)) {
      good = probe
      stride *= 2
      probe = good + stride
    }
    let hi = Math.min(probe, last + 1) - 1
    while (good < hi) {
      const mid = Math.ceil((good + hi) / 2)
      if (fits(mid)) good = mid
      else hi = mid - 1
    }

    const ring = bufferConvex(hullOf(good), pad).map(([x, y]) => toLatLng(x, y))
    chunks.push({ ring, fromKm: cum[idx[start]], toKm: cum[idx[good]] })
    start = good
  } while (start < last)

  return chunks
}

/**
 * Spatial index over a route's segments, to answer "how far from the road is this station, and at
 * which kilometre of the trip?" in roughly constant time per station.
 */
export function createRouteIndex(coords, cellKm = 2) {
  const cum = cumulativeKm(coords)
  const cellDeg = cellKm / KM_PER_DEG
  const cells = new Map()
  // Longitude cells are as wide in degrees as latitude ones: at Italian latitudes that makes them
  // narrower in km, which only means a few more buckets, never a missed segment.
  const key = (i, j) => i * 1_000_003 + j

  for (let s = 0; s < coords.length - 1; s++) {
    const [aLat, aLng] = coords[s]
    const [bLat, bLng] = coords[s + 1]
    const i0 = Math.floor(Math.min(aLat, bLat) / cellDeg)
    const i1 = Math.floor(Math.max(aLat, bLat) / cellDeg)
    const j0 = Math.floor(Math.min(aLng, bLng) / cellDeg)
    const j1 = Math.floor(Math.max(aLng, bLng) / cellDeg)
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = key(i, j)
        const bucket = cells.get(k)
        if (bucket) bucket.push(s)
        else cells.set(k, [s])
      }
    }
  }

  return {
    lengthKm: cum[cum.length - 1] ?? 0,
    /** Nearest point of the route within `maxKm`, or null. */
    locate(lat, lng, maxKm) {
      const reach = Math.ceil(maxKm / cellKm / Math.cos(Math.min(Math.abs(lat), 80) * RAD)) + 1
      const ci = Math.floor(lat / cellDeg)
      const cj = Math.floor(lng / cellDeg)
      const kx = KM_PER_DEG * Math.cos(lat * RAD)
      const ky = KM_PER_DEG
      let best = Infinity
      let bestAlong = 0
      const seen = new Set()
      for (let i = ci - reach; i <= ci + reach; i++) {
        for (let j = cj - reach; j <= cj + reach; j++) {
          const bucket = cells.get(key(i, j))
          if (!bucket) continue
          for (const s of bucket) {
            if (seen.has(s)) continue
            seen.add(s)
            const [aLat, aLng] = coords[s]
            const [bLat, bLng] = coords[s + 1]
            const ax = (aLng - lng) * kx
            const ay = (aLat - lat) * ky
            const dx = (bLng - aLng) * kx
            const dy = (bLat - aLat) * ky
            const len2 = dx * dx + dy * dy
            let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0
            t = t < 0 ? 0 : t > 1 ? 1 : t
            const ex = ax + t * dx
            const ey = ay + t * dy
            const d2 = ex * ex + ey * ey
            if (d2 < best) {
              best = d2
              bestAlong = cum[s] + t * (cum[s + 1] - cum[s])
            }
          }
        }
      }
      const off = Math.sqrt(best)
      return off <= maxKm ? { offKm: off, alongKm: bestAlong } : null
    },
  }
}

/** [[west, south], [east, north]] of a [lat, lng] list. */
export function boundsOf(coords) {
  let south = Infinity
  let north = -Infinity
  let west = Infinity
  let east = -Infinity
  for (const [lat, lng] of coords) {
    if (lat < south) south = lat
    if (lat > north) north = lat
    if (lng < west) west = lng
    if (lng > east) east = lng
  }
  return [
    [west, south],
    [east, north],
  ]
}

export function pointInBounds(lat, lng, bounds) {
  const [[west, south], [east, north]] = bounds
  return lat >= south && lat <= north && lng >= west && lng <= east
}

/** Ray casting on [lat, lng] rings (planar is fine at corridor scale). */
export function pointInRing(lat, lng, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i]
    const [yj, xj] = ring[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
