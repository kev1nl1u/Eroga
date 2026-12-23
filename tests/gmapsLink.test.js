import { describe, expect, it } from 'vitest'
import {
  extractUrl,
  isGoogleMapsLink,
  needsResolution,
  parseGoogleMapsDirections,
} from '../src/lib/gmapsLink'

describe('Google Maps links', () => {
  it('finds the link inside shared text', () => {
    expect(extractUrl('Guarda qui: https://maps.app.goo.gl/AbCd123.')).toBe(
      'https://maps.app.goo.gl/AbCd123',
    )
  })

  it('recognises hosts', () => {
    expect(isGoogleMapsLink('https://www.google.com/maps/dir/A/B')).toBe(true)
    expect(isGoogleMapsLink('https://maps.google.it/?daddr=Roma')).toBe(true)
    expect(isGoogleMapsLink('https://example.com/maps')).toBe(false)
    expect(needsResolution('https://maps.app.goo.gl/x')).toBe(true)
  })

  it('reads stops from the path', () => {
    const { stops } = parseGoogleMapsDirections(
      'https://www.google.com/maps/dir/Genova,+GE/La+Spezia,+SP/@44.2,9.4,9z/data=!4m2!4m1!3e0',
    )
    expect(stops).toEqual(['Genova, GE', 'La Spezia, SP'])
  })

  it('reads origin, waypoints and destination from the query', () => {
    const { stops, preferences } = parseGoogleMapsDirections(
      'https://www.google.com/maps/dir/?api=1&origin=Milano&destination=Roma&waypoints=Bologna|Firenze&avoid=tolls',
    )
    expect(stops).toEqual(['Milano', 'Bologna', 'Firenze', 'Roma'])
    expect(preferences.avoidTolls).toBe(true)
  })

  it('splits legacy "to:" chains', () => {
    const { stops } = parseGoogleMapsDirections(
      'https://maps.google.com/?saddr=Torino&daddr=Asti+to:Alessandria',
    )
    expect(stops).toEqual(['Torino', 'Asti', 'Alessandria'])
  })

  it('rejects links without a trip', () => {
    expect(() => parseGoogleMapsDirections('https://www.google.com/maps/place/Roma')).toThrow()
  })
})
