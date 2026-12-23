import { describe, expect, it } from 'vitest'
import { decodePolyline6 } from '../src/lib/routing'

function encode(coords, precision = 1e6) {
  let out = ''
  let lastLat = 0
  let lastLng = 0
  const push = (value) => {
    let v = value < 0 ? ~(value << 1) : value << 1
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
      v >>= 5
    }
    out += String.fromCharCode(v + 63)
  }
  for (const [lat, lng] of coords) {
    const iLat = Math.round(lat * precision)
    const iLng = Math.round(lng * precision)
    push(iLat - lastLat)
    push(iLng - lastLng)
    lastLat = iLat
    lastLng = iLng
  }
  return out
}

describe('decodePolyline6', () => {
  it('round-trips Valhalla polylines', () => {
    const coords = [
      [45.464211, 9.191383],
      [44.494887, 11.342616],
      [41.902782, 12.496366],
      [38.115556, 13.361389],
    ]
    const decoded = decodePolyline6(encode(coords))
    expect(decoded).toHaveLength(4)
    decoded.forEach(([lat, lng], k) => {
      expect(lat).toBeCloseTo(coords[k][0], 6)
      expect(lng).toBeCloseTo(coords[k][1], 6)
    })
  })
})
