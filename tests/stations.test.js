import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeStation, stationsInPolygon } from '../src/lib/stations'

const raw = (overrides = {}) => ({
  id: 1,
  name: 'IP RIPAMONTI',
  brand: 'Api-Ip',
  location: { lat: 45.44, lng: 9.2 },
  insertDate: '2026-12-22T08:00:00+01:00',
  fuels: [
    { fuelId: 1, name: 'Benzina', price: 1.799, isSelf: true },
    { fuelId: 2, name: 'Gasolio', price: 0, isSelf: true },
  ],
  ...overrides,
})

afterEach(() => vi.unstubAllGlobals())

describe('normalizeStation', () => {
  it('keeps plausible prices and drops the rest', () => {
    const station = normalizeStation(raw())
    expect(station.fuels).toHaveLength(1)
    expect(station.prices.benzina).toEqual({ self: 1.799 })
  })

  it('does not repeat the brand in the name', () => {
    expect(normalizeStation(raw()).brand).toBe('IP')
    expect(normalizeStation(raw()).name).toBe('Ripamonti')
  })

  it('rejects stations without coordinates or prices', () => {
    expect(normalizeStation(raw({ location: { lat: 0, lng: 0 } }))).toBeNull()
    expect(normalizeStation(raw({ fuels: [] }))).toBeNull()
  })
})

describe('stationName', async () => {
  const { stationName } = await import('../src/lib/stations')

  it('drops operator codes and names that repeat the brand', () => {
    expect(stationName('8052', 'Tamoil')).toBe('')
    expect(stationName('56232 MILANO', 'Eni')).toBe('Milano')
    expect(stationName('PV 1234 - LODI', 'Q8')).toBe('Lodi')
    expect(stationName('RETITALIA', 'Retitalia')).toBe('')
    expect(stationName('IP RIPAMONTI', 'IP')).toBe('Ripamonti')
  })

  it('keeps real names, numbers included', () => {
    expect(stationName('STAZIONE IL POLO', 'IP')).toBe('Stazione il Polo')
    expect(stationName('VIA ROMA 123', 'Eni')).toBe('Via Roma 123')
    expect(stationName('A4 SALERNO-REGGIO', 'Esso')).toBe('A4 Salerno-Reggio')
  })
})

describe('tidyAddress', async () => {
  const { tidyAddress } = await import('../src/lib/stations')

  it('lowers shouted town names, keeps numerals and province codes', () => {
    expect(tidyAddress('Via Giuseppe Ripamonti 567 - 20142 MILANO (MI)')).toBe(
      'Via Giuseppe Ripamonti 567 - 20142 Milano (MI)',
    )
    expect(tidyAddress('Viale XXIV Maggio 3 - 47121 FORLÌ (fc)')).toBe(
      'Viale XXIV Maggio 3 - 47121 Forlì (FC)',
    )
  })
})

describe('stationsInPolygon', () => {
  it('drops placeholder coordinates shared by three or more stations', async () => {
    const spot = { lat: 45.4688768, lng: 9.2012544 }
    const results = [
      raw({ id: 1, location: spot }),
      raw({ id: 2, location: spot }),
      raw({ id: 3, location: spot }),
      // The same placeholder, nudged east by hand: same latitude to the last digit.
      raw({ id: 6, location: { lat: 45.46887679999998, lng: 9.202971013769522 } }),
      // A real neighbour a few hundred metres away stays.
      raw({ id: 7, location: { lat: 45.4702113, lng: 9.2031877 } }),
      raw({ id: 4, location: { lat: 45.45, lng: 9.18 } }),
      raw({ id: 5, location: { lat: 45.45, lng: 9.18 } }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, results }), { status: 200 })),
    )
    const stations = await stationsInPolygon([
      [45, 9],
      [46, 9],
      [46, 10],
    ])
    expect(stations.map((station) => station.id)).toEqual([7, 4, 5])
  })
})

describe('parseHours', async () => {
  const { parseHours } = await import('../src/lib/stations')
  const day = (id, extra) => ({ giornoSettimanaId: id, flagNonComunicato: false, ...extra })

  it('collapses a week of identical hours', () => {
    const week = [1, 2, 3, 4, 5, 6, 7].map((id) => day(id, { flagH24: true }))
    expect(parseHours(week)).toEqual([{ day: 'Tutti i giorni', text: '24 ore' }])
  })

  it('groups consecutive days', () => {
    const open = {
      flagOrarioContinuato: true,
      oraAperturaOrarioContinuato: '07:00:00',
      oraChiusuraOrarioContinuato: '19:30:00',
    }
    const rows = parseHours(
      [1, 2, 3, 4, 5].map((id) => day(id, open)).concat(day(6, { flagChiusura: true })),
    )
    expect(rows).toEqual([
      { day: 'Lun–Ven', text: '07:00–19:30' },
      { day: 'Sab', text: 'Chiuso' },
    ])
  })

  it('is null when nothing was communicated', () => {
    expect(parseHours([{ giornoSettimanaId: 1, flagNonComunicato: true }])).toBeNull()
  })
})
