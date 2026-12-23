const COORD_RE = /^-?\d{1,3}(\.\d+)?,\s*-?\d{1,3}(\.\d+)?$/
const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'g.co'])
const GOOGLE_HOST_RE = /^(www\.|maps\.)?google(\.[a-z]{2,3})+$/

export function extractUrl(text) {
  const match = String(text ?? '').match(/https?:\/\/\S+/)
  return match ? match[0].replace(/[).,]+$/, '') : ''
}

export function isGoogleMapsLink(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return SHORT_HOSTS.has(host) || GOOGLE_HOST_RE.test(host)
  } catch {
    return false
  }
}

export function needsResolution(rawUrl) {
  try {
    return SHORT_HOSTS.has(new URL(rawUrl).hostname.toLowerCase())
  } catch {
    return false
  }
}

export function isCoordinate(stop) {
  return COORD_RE.test(String(stop).trim())
}

export function parseCoordinate(stop) {
  const [lat, lng] = String(stop)
    .split(',')
    .map((part) => Number(part.trim()))
  return { lat, lng }
}

function cleanStop(value) {
  const decoded = decodeURIComponent(String(value).replace(/\+/g, ' ')).trim()
  // Google appends an opaque place id to some stops: "Roma/data=!4m..." style
  return decoded.replace(/\s+/g, ' ')
}

function stopsFromPath(pathname) {
  const marker = '/dir/'
  const index = pathname.indexOf(marker)
  if (index === -1) return []

  return pathname
    .slice(index + marker.length)
    .split('/')
    .filter((segment) => segment && !segment.startsWith('@') && !segment.includes('='))
    .map(cleanStop)
    .filter(Boolean)
}

function stopsFromQuery(params) {
  const stops = []
  const origin = params.get('origin') ?? params.get('saddr')
  // `get()` decodifica i '+' in spazi: per i link legacy leggiamo il valore grezzo.
  const rawDestination = params.get('destination') ?? params.get('daddr')
  const destination =
    rawDestination && / to:/i.test(rawDestination)
      ? rawDestination.replace(/ to:/gi, '+to:')
      : rawDestination

  if (origin) stops.push(cleanStop(origin))

  const waypoints = params.get('waypoints')
  if (waypoints) {
    waypoints
      .split('|')
      .map(cleanStop)
      .filter(Boolean)
      .forEach((stop) => stops.push(stop))
  }

  if (destination) {
    // legacy maps links chain stops as "A+to:B+to:C" — split before decoding,
    // altrimenti i "+" diventano spazi e il separatore sparisce.
    destination
      .split(/\+to:/i)
      .map(cleanStop)
      .filter(Boolean)
      .forEach((stop) => stops.push(stop))
  }

  return stops
}

// Blocco opzioni del blob `data=`: una serie di booleani `!<n>b<0|1>`.
const DATA_OPTIONS_RE = /!2m\d+((?:!\d+b[01])+)/

/**
 * Preferenze di percorso leggibili dal link.
 * `avoid=` è documentato (Maps URLs API). I flag dentro `data=` non lo sono:
 * `11b1` compare sui link condivisi di un percorso senza pedaggi, quindi lo
 * trattiamo come indizio — non come certezza — per preselezionare l'opzione.
 */
export function parseRoutePreferences(rawUrl) {
  const preferences = { avoidTolls: false, avoidHighways: false, avoidFerries: false, flags: [] }
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    return preferences
  }

  const avoid = url.searchParams.get('avoid') ?? ''
  avoid.split('|').forEach((token) => {
    if (token === 'tolls') preferences.avoidTolls = true
    if (token === 'highways') preferences.avoidHighways = true
    if (token === 'ferries') preferences.avoidFerries = true
  })

  const dataSegment = url.pathname.split('/').find((segment) => segment.startsWith('data='))
  const match = dataSegment?.match(DATA_OPTIONS_RE)
  if (match) {
    preferences.flags = match[1].split('!').filter(Boolean)
    if (preferences.flags.includes('11b1')) preferences.avoidTolls = true
  }

  return preferences
}

/**
 * Extracts the ordered stops of a Google Maps directions link.
 * Only origin/waypoints/destination are read — the opaque `data=` blob that
 * encodes which alternative was selected is not decodable, so the path is
 * rebuilt by routing through the same stops.
 */
export function parseGoogleMapsDirections(rawUrl) {
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error('Link non valido')
  }

  const preferences = parseRoutePreferences(rawUrl)
  const stops = [...stopsFromQuery(url.searchParams)]
  if (stops.length < 2) {
    const fromPath = stopsFromPath(url.pathname)
    if (fromPath.length >= 2) return { stops: fromPath, preferences }
  }

  if (stops.length < 2) {
    throw new Error('Il link non contiene un percorso (partenza e destinazione).')
  }
  return { stops, preferences }
}
