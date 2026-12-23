import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkAddress } from '../src/lib/geocode'

const photon = (features) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ features }), { status: 200 })),
  )

afterEach(() => vi.unstubAllGlobals())

describe('checkAddress', () => {
  const address = 'Via Giuseppe Ripamonti 567 - 20142 Milano (MI)'
  const house = {
    geometry: { coordinates: [9.2099, 45.40069] },
    properties: {
      osm_key: 'place',
      street: 'Via Giuseppe Ripamonti',
      housenumber: '567',
      postcode: '20142',
      city: 'Milano',
    },
  }

  it('measures from the house number', async () => {
    photon([house])
    const result = await checkAddress(address, { lat: 45.4713, lng: 9.1919 })
    expect(result.exact).toBe(true)
    expect(result.km).toBeGreaterThan(7)
  })

  it('queries the street with postcode and town', async () => {
    photon([house])
    await checkAddress('S.S. 36 - Km 12 - 23900 Lecco (LC)', { lat: 45.85, lng: 9.39 })
    const url = new URL(fetch.mock.calls[0][0])
    expect(url.searchParams.get('q')).toBe('S.S. 36 - Km 12, 23900 Lecco')
  })

  it('counts a street from its extent, so long roads do not raise false alarms', async () => {
    photon([
      {
        geometry: { coordinates: [9.2, 45.42] },
        properties: {
          osm_key: 'highway',
          name: 'Via Giuseppe Ripamonti',
          city: 'Milano',
          extent: [9.19, 45.45, 9.21, 45.39],
        },
      },
    ])
    const result = await checkAddress(address, { lat: 45.44, lng: 9.2 })
    expect(result.km).toBe(0)
  })

  it('ignores a different street that fuzzy search offered instead', async () => {
    photon([{ ...house, properties: { ...house.properties, street: 'Via Roma' } }])
    expect(await checkAddress(address, { lat: 45.4713, lng: 9.1919 })).toBeNull()
  })

  it('treats another house number on the same street as street level', async () => {
    photon([{ ...house, properties: { ...house.properties, housenumber: '12' } }])
    const result = await checkAddress(address, { lat: 45.4713, lng: 9.1919 })
    expect(result.exact).toBe(false)
  })

  it('ignores matches in another town', async () => {
    photon([{ ...house, properties: { ...house.properties, city: 'Roma', postcode: '00100' } }])
    expect(await checkAddress(address, { lat: 45.4713, lng: 9.1919 })).toBeNull()
  })
})

describe('checkAddress, town fallback', () => {
  const respond = (...bodies) => {
    const fn = vi.fn()
    for (const features of bodies) {
      fn.mockResolvedValueOnce(new Response(JSON.stringify({ features }), { status: 200 }))
    }
    vi.stubGlobal('fetch', fn)
    return fn
  }
  const finale = {
    geometry: { coordinates: [11.293905, 44.834574] },
    properties: {
      osm_key: 'place',
      name: 'Finale Emilia',
      postcode: '41034',
      extent: [11.1784194, 44.905369, 11.3689308, 44.794599],
    },
  }
  const elsewhere = {
    geometry: { coordinates: [11.2876401, 44.7222887] },
    properties: {
      osm_key: 'place',
      street: 'Via Dante Alighieri',
      housenumber: '6a',
      city: 'Cento',
    },
  }
  const address = 'Dante Alighieri 6/A - 41034 Finale Emilia (MO)'
  const milan = { lat: 45.4642, lng: 9.18998 }

  it('falls back to the town when the street is unknown, and does not bias towards the pin', async () => {
    const fn = respond([elsewhere], [finale])
    const result = await checkAddress(address, milan)
    expect(result.exact).toBe(false)
    expect(result.km).toBeGreaterThan(100)
    const first = new URL(fn.mock.calls[0][0])
    expect(first.searchParams.has('lat')).toBe(false)
    expect(new URL(fn.mock.calls[1][0]).searchParams.getAll('layer')).toEqual(['city', 'district'])
  })

  it('accepts a pin inside the town', async () => {
    respond([], [finale])
    const result = await checkAddress(address, { lat: 44.83, lng: 11.29 })
    expect(result.km).toBe(0)
  })

  it('skips a namesake in another province', async () => {
    respond([], [{ ...finale, properties: { ...finale.properties, postcode: '90100' } }])
    expect(await checkAddress(address, milan)).toBeNull()
  })
})
