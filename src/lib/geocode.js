import { haversineKm } from './geo'

// Photon is built for search-as-you-type on OpenStreetMap data (Nominatim's policy forbids it);
// Nominatim stays as the fallback for one-shot lookups.
const PHOTON = 'https://photon.komoot.io'
const NOMINATIM = 'https://nominatim.openstreetmap.org'
// Italy plus San Marino and the Vatican; Photon has no country filter, a bbox does the job.
const ITALY_BBOX = '6.6,35.2,18.6,47.1'

const PLACE_TYPES = new Set([
  'city',
  'town',
  'village',
  'hamlet',
  'suburb',
  'locality',
  'county',
  'state',
  'district',
])

function describe(properties) {
  const { name, street, housenumber, city, county, state, type, postcode } = properties
  const title = name || [street, housenumber].filter(Boolean).join(' ') || city || county || ''
  const parts = []
  if (name && street) parts.push([street, housenumber].filter(Boolean).join(' '))
  for (const part of [city, county, state]) {
    if (part && part !== title && !parts.includes(part)) parts.push(part)
  }
  if (!parts.length && postcode) parts.push(postcode)
  return { title, detail: parts.slice(0, 2).join(', '), area: PLACE_TYPES.has(type) }
}

function fromPhoton(feature) {
  const [lng, lat] = feature.geometry.coordinates
  const { title, detail, area } = describe(feature.properties)
  const extent = feature.properties.extent
  return {
    id: `${feature.properties.osm_type}${feature.properties.osm_id}`,
    title,
    detail,
    lat,
    lng,
    // [west, north, east, south] in Photon's order; turned into map bounds.
    bounds: extent
      ? [
          [extent[0], extent[3]],
          [extent[2], extent[1]],
        ]
      : null,
    area,
  }
}

// Things people do not drive to: a bus stop, a bar or a building that happens to be called "Torino".
const NOISE_KEYS = new Set([
  'building',
  'public_transport',
  'shop',
  'craft',
  'office',
  'emergency',
  'man_made',
  'power',
])
const NOISE_VALUES = new Set([
  'bus_stop',
  'platform',
  'stop_position',
  'restaurant',
  'cafe',
  'bar',
  'pub',
  'fast_food',
  'ice_cream',
  'bicycle_rental',
  'vending_machine',
  'bench',
  'atm',
  'post_box',
  'telephone',
  'hotel',
  'guest_house',
  'apartment',
])

function useful({ osm_key: key, osm_value: value, housenumber }) {
  if (housenumber) return true // an address, even when OSM files it under a building
  return !NOISE_KEYS.has(key) && !NOISE_VALUES.has(value)
}

export async function searchPlaces(query, { near, signal } = {}) {
  // "default" = names as written locally; without it Photon follows Accept-Language ("Milan").
  const params = new URLSearchParams({ q: query, limit: '12', bbox: ITALY_BBOX, lang: 'default' })
  if (near) {
    params.set('lat', near.lat.toFixed(3))
    params.set('lon', near.lng.toFixed(3))
  }
  const response = await fetch(`${PHOTON}/api/?${params}`, { signal })
  if (!response.ok) throw new Error('Ricerca non disponibile')
  const data = await response.json()
  const seen = new Set()
  return (data.features ?? [])
    .filter((feature) => useful(feature.properties))
    .map(fromPhoton)
    .filter((place) => {
      const key = `${place.title}|${place.detail}`
      if (!place.title || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 6)
}

export async function reverseGeocode(lat, lng, { signal } = {}) {
  try {
    const response = await fetch(`${PHOTON}/reverse?lat=${lat}&lon=${lng}&lang=default`, { signal })
    const feature = (await response.json()).features?.[0]
    if (!feature) return ''
    const { street, city, county, name } = feature.properties
    return [street ?? name, city ?? county].filter(Boolean).join(', ')
  } catch {
    return ''
  }
}

/** Best single match for a free-text stop (Google Maps links carry names, not coordinates). */
export async function geocodeOne(query, { near, signal } = {}) {
  try {
    const [first] = await searchPlaces(query, { near, signal })
    if (first) return first
  } catch (error) {
    if (signal?.aborted) throw error
  }
  const params = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'it', q: query })
  const response = await fetch(`${NOMINATIM}/search?${params}`, { signal })
  const [hit] = await response.json()
  if (!hit) return null
  return {
    id: `n${hit.place_id}`,
    title: query,
    detail: '',
    lat: Number(hit.lat),
    lng: Number(hit.lon),
  }
}

/** Kilometres from a point to a [[west, north], [east, south]] box; 0 inside it. */
function kmToBox({ lat, lng }, [[west, north], [east, south]]) {
  const clampedLat = Math.min(north, Math.max(south, lat))
  const clampedLng = Math.min(east, Math.max(west, lng))
  return haversineKm(lat, lng, clampedLat, clampedLng)
}

const fold = (text) =>
  String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, '')

/** Kilometres from the pin to the nearest place named `town` (several towns share a name). */
async function checkTown(town, postcode, pin, signal) {
  const params = new URLSearchParams({ q: town, limit: '5', bbox: ITALY_BBOX, lang: 'default' })
  params.append('layer', 'city')
  params.append('layer', 'district')
  const response = await fetch(`${PHOTON}/api/?${params}`, { signal })
  if (!response.ok) return null
  const { features = [] } = await response.json()
  const wanted = fold(town)
  let best = null
  for (const feature of features) {
    const props = feature.properties
    if (fold(props.name) !== wanted) continue
    // Postcodes start with the province's digits: a namesake elsewhere in Italy does not count.
    if (postcode && props.postcode && props.postcode.slice(0, 2) !== postcode.slice(0, 2)) continue
    const [lng, lat] = feature.geometry.coordinates
    const extent = props.extent
    const km = extent
      ? kmToBox(pin, [
          [extent[0], extent[1]],
          [extent[2], extent[3]],
        ])
      : // A bare point stands for a whole hamlet or town: allow for its size.
        Math.max(0, haversineKm(pin.lat, pin.lng, lat, lng) - 10)
    if (!best || km < best.km) best = { lat, lng, km, exact: false }
  }
  return best
}

/**
 * How far a registry address is from the registry's own pin, or null when the address cannot be
 * placed with confidence. Addresses come as "Via Ripamonti 567 - 20142 Milano (MI)". A house
 * number is a point; a street alone counts from its bounding box, so a long road never raises a
 * false alarm; a street OpenStreetMap does not know falls back to the town's boundary box. The
 * search is not biased towards the pin: the pin is what is being checked.
 */
export async function checkAddress(address, pin, { signal } = {}) {
  const match = /^(.*)\s+-\s+(\d{5})?\s*([^(]+?)\s*(?:\((\w{2})\))?$/.exec(String(address).trim())
  if (!match) return null
  const [, street, postcode, town] = match
  const number = /(\d+)(?:\s*[/-]?\s*[a-z]{1,3})?\s*$/i.exec(street)?.[1]
  const params = new URLSearchParams({
    q: `${street}, ${postcode ?? ''} ${town}`.replace(/\s+/g, ' '),
    limit: '5',
    bbox: ITALY_BBOX,
    lang: 'default',
  })
  const response = await fetch(`${PHOTON}/api/?${params}`, { signal })
  if (!response.ok) return null
  const { features = [] } = await response.json()
  const wanted = fold(town)
  const asked = fold(street)
  for (const feature of features) {
    const props = feature.properties
    const name = props.street ?? (props.osm_key === 'highway' ? props.name : null)
    // Fuzzy search happily answers "Via Roma" for "Via Romagna": the street's most distinctive
    // word must be in the registry's address ("Ripamonti" survives "V. G. RIPAMONTI").
    const key = String(name ?? '')
      .split(/[\s'’.-]+/)
      .map(fold)
      .sort((a, b) => b.length - a.length)[0]
    if (!key || key.length < 4 || !asked.includes(key)) continue
    const sameTown = [props.city, props.town, props.village, props.county, props.district].some(
      (part) => part && fold(part) === wanted,
    )
    if (!sameTown && !(postcode && props.postcode === postcode)) continue
    const [lng, lat] = feature.geometry.coordinates
    const exact = Boolean(number) && Number.parseInt(props.housenumber, 10) === Number(number)
    const extent = props.extent
    const km =
      exact || !extent
        ? haversineKm(pin.lat, pin.lng, lat, lng)
        : kmToBox(pin, [
            [extent[0], extent[1]],
            [extent[2], extent[3]],
          ])
    return { lat, lng, km, exact }
  }
  return checkTown(town, postcode, pin, signal)
}
