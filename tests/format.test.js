import { describe, expect, it } from 'vitest'
import { formatAge, formatDuration, formatKm, splitPrice, tidyName } from '../src/lib/format'

describe('format', () => {
  it('splits prices like a price board', () => {
    expect(splitPrice(1.789)).toEqual(['1,78', '9'])
    expect(splitPrice(1.8)).toEqual(['1,80', '0'])
    expect(splitPrice(0.719)).toEqual(['0,71', '9'])
    // Floating point noise must not change the digits.
    expect(splitPrice(1.7889999999)).toEqual(['1,78', '9'])
  })

  it('formats distances', () => {
    expect(formatKm(0.35)).toBe('350 m')
    expect(formatKm(1.24)).toBe('1,2 km')
    expect(formatKm(12.3)).toBe('12 km')
  })

  it('formats durations', () => {
    expect(formatDuration(42)).toBe('42 min')
    expect(formatDuration(120)).toBe('2 h')
    expect(formatDuration(189)).toBe('3 h 09')
  })

  it('formats ages relative to now', () => {
    const now = Date.parse('2026-12-22T12:00:00Z')
    expect(formatAge(now - 12 * 60_000, now)).toBe('12 min fa')
    expect(formatAge(now - 3 * 3_600_000, now)).toBe('3 h fa')
  })

  it('softens shouted names and keeps acronyms', () => {
    expect(tidyName('IP RIPAMONTI')).toBe('IP Ripamonti')
    expect(tidyName('STAZIONE DI SERVIZIO SS 36')).toMatch(/^Stazione di Servizio SS 36$/)
  })
})
