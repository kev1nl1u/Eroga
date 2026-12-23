import { describe, expect, it } from 'vitest'
import {
  bufferConvex,
  convexHull,
  corridorPolygons,
  createRouteIndex,
  cumulativeKm,
  haversineKm,
  pointInRing,
  polygonArea,
  projector,
  simplifyIndices,
} from '../src/lib/geo'

// A wiggly 120 km route across the Po valley, densely sampled like a real road geometry.
function sampleRoute() {
  const coords = []
  for (let k = 0; k <= 1200; k++) {
    const t = k / 1200
    coords.push([45.2 + 0.25 * Math.sin(t * Math.PI * 3) + t * 0.1, 9.0 + t * 1.5])
  }
  return coords
}

describe('distances', () => {
  it('measures Milano–Roma in a straight line', () => {
    expect(haversineKm(45.4642, 9.19, 41.9028, 12.4964)).toBeCloseTo(477, -1)
  })

  it('accumulates along a polyline', () => {
    const cum = cumulativeKm([
      [45, 9],
      [45, 9.1],
      [45, 9.2],
    ])
    expect(cum[0]).toBe(0)
    expect(cum[2]).toBeCloseTo(2 * haversineKm(45, 9, 45, 9.1), 6)
  })

  it('projects and unprojects without drift', () => {
    const { toXY, toLatLng } = projector(45, 9)
    const [lat, lng] = toLatLng(...toXY(45.31, 9.47))
    expect(lat).toBeCloseTo(45.31, 6)
    expect(lng).toBeCloseTo(9.47, 6)
  })
})

describe('simplification and hulls', () => {
  it('keeps the endpoints and drops collinear points', () => {
    const line = Array.from({ length: 50 }, (_, k) => [45, 9 + k * 0.01])
    expect(simplifyIndices(line, 0.05)).toEqual([0, 49])
  })

  it('hulls a square with an inner point', () => {
    const hull = convexHull([
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
      [2, 2],
    ])
    expect(hull).toHaveLength(4)
    expect(Math.abs(polygonArea(hull))).toBeCloseTo(16, 6)
  })

  it('buffers a hull so every point within r is inside', () => {
    const hull = convexHull([
      [0, 0],
      [10, 0],
      [5, 6],
    ])
    const ring = bufferConvex(hull, 2)
    // Probe points exactly r away from the vertices, outward.
    for (const [x, y] of [
      [-2, 0],
      [12, 0],
      [5, 8],
      [5, -2],
    ]) {
      expect(
        pointInRing(
          y,
          x,
          ring.map(([px, py]) => [py, px]),
        ),
      ).toBe(true)
    }
  })
})

describe('corridor polygons', () => {
  it('covers every point within the radius of the route', () => {
    const coords = sampleRoute()
    const radius = 2
    const chunks = corridorPolygons(coords, radius)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.length).toBeLessThan(20)

    const { toXY, toLatLng } = projector(45.3, 9.7)
    let probes = 0
    for (let k = 0; k < coords.length; k += 7) {
      const [x, y] = toXY(...coords[k])
      for (let a = 0; a < 8; a++) {
        const angle = (a / 8) * Math.PI * 2
        const [lat, lng] = toLatLng(
          x + Math.cos(angle) * radius * 0.98,
          y + Math.sin(angle) * radius * 0.98,
        )
        expect(chunks.some((chunk) => pointInRing(lat, lng, chunk.ring))).toBe(true)
        probes++
      }
    }
    expect(probes).toBeGreaterThan(1000)
  })

  it('handles a single point and a two-point route', () => {
    expect(corridorPolygons([[45, 9]], 1)).toHaveLength(1)
    expect(
      corridorPolygons(
        [
          [45, 9],
          [45.5, 9.5],
        ],
        1,
      ),
    ).toHaveLength(1)
  })
})

describe('route index', () => {
  const coords = sampleRoute()
  const index = createRouteIndex(coords, 2)
  const cum = cumulativeKm(coords)

  it('locates a point on the road at its kilometre', () => {
    const hit = index.locate(...coords[600], 1)
    expect(hit.offKm).toBeLessThan(0.01)
    expect(hit.alongKm).toBeCloseTo(cum[600], 1)
  })

  it('measures the detour of a point off the road', () => {
    const [lat, lng] = coords[300]
    const hit = index.locate(lat + 0.009, lng, 3)
    expect(hit.offKm).toBeGreaterThan(0.3)
    expect(hit.offKm).toBeLessThan(1.05)
  })

  it('rejects what is beyond the radius', () => {
    const [lat, lng] = coords[300]
    expect(index.locate(lat + 0.2, lng, 2)).toBeNull()
  })
})
