import { describe, expect, it } from 'vitest'
import { createAreaLoader, mergeCells } from '../src/lib/areaLoader'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('mergeCells', () => {
  it('merges a block of cells into one rectangle', () => {
    const cells = []
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cells.push([i, j])
    expect(mergeCells(cells)).toEqual([{ i0: 0, i1: 2, j0: 0, j1: 2 }])
  })

  it('caps rectangle sides', () => {
    const cells = Array.from({ length: 10 }, (_, j) => [0, j])
    const rects = mergeCells(cells, 4)
    expect(rects).toHaveLength(3)
    expect(rects.every((rect) => rect.j1 - rect.j0 < 4)).toBe(true)
  })
})

describe('area loader', () => {
  const station = (id, lat, lng) => ({ id, lat, lng })

  it('refuses views that are too wide', () => {
    const loader = createAreaLoader({ fetchPolygon: async () => [], onChange() {} })
    expect(loader.request({ west: 7, south: 40, east: 12, north: 45 })).toBe(false)
  })

  it('loads missing cells once and serves them from cache', async () => {
    const calls = []
    const loader = createAreaLoader({
      fetchPolygon: async (ring) => {
        calls.push(ring)
        return [station(1, 45.46, 9.19), station(2, 45.47, 9.21)]
      },
      onChange() {},
    })
    const view = { west: 9.15, south: 45.44, east: 9.25, north: 45.49 }
    expect(loader.request(view)).toBe(true)
    await tick()
    await tick()
    expect(calls.length).toBeGreaterThan(0)
    const first = calls.length
    expect(
      loader
        .stationsIn(view)
        .map((s) => s.id)
        .sort(),
    ).toEqual([1, 2])

    loader.request(view)
    await tick()
    expect(calls.length).toBe(first)
  })
})

describe('area loader failures', () => {
  it('remembers failed cells until they are retried', async () => {
    const loader = createAreaLoader({
      fetchPolygon: async () => {
        throw new Error('down')
      },
      onChange() {},
    })
    const view = { west: 9.15, south: 45.44, east: 9.25, north: 45.49 }
    loader.request(view)
    await tick()
    await tick()
    expect(loader.loading).toBe(false)
    expect(loader.failedIn(view)).toBe(true)
    loader.reset()
    expect(loader.failedIn(view)).toBe(false)
  })
})
