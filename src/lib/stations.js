import { brandKey, brandLabel } from './brands'
import { tidyName } from './format'
import { priceTable } from './fuels'

// Same-origin in every environment: Vite proxies it in dev, a Pages Function in production.
const API = '/ospzApi'
// Typos happen at the source (0.001, 19.99): anything outside this band is not a real pump price.
const MIN_PRICE = 0.3
const MAX_PRICE = 4

export class StationsError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Aborts on the caller's signal or after `ms`, whichever comes first. */
function deadline(signal, ms) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), ms)
  const forward = () => controller.abort(signal.reason)
  if (signal) {
    if (signal.aborted) forward()
    else signal.addEventListener('abort', forward, { once: true })
  }
  return {
    signal: controller.signal,
    done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forward)
    },
  }
}

// MIMIT answers bursts with 429: every caller shares one small pool of connections.
const MAX_IN_FLIGHT = 4
let inFlight = 0
const waiting = []

async function acquire(signal) {
  while (inFlight >= MAX_IN_FLIGHT) {
    await new Promise((resolve) => waiting.push(resolve))
    signal?.throwIfAborted()
  }
  inFlight++
}

function release() {
  inFlight--
  waiting.shift()?.()
}

async function request(path, init, { signal, retries = 3, timeout = 25_000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let wait = 600 * 2 ** attempt
    await acquire(signal)
    const guard = deadline(signal, timeout)
    try {
      const response = await fetch(`${API}${path}`, { ...init, signal: guard.signal })
      if (response.ok) return await response.json()
      const retryable = response.status === 429 || response.status >= 500
      if (!retryable || attempt >= retries) {
        throw new StationsError(
          response.status === 429
            ? 'Il servizio prezzi è sovraccarico, riprova tra poco'
            : 'Il servizio prezzi del Ministero non risponde',
        )
      }
      const retryAfter = Number(response.headers.get('Retry-After'))
      if (retryAfter > 0) wait = Math.min(10_000, retryAfter * 1000)
    } catch (error) {
      if (signal?.aborted) throw error
      if (error instanceof StationsError) throw error
      if (attempt >= retries)
        throw new StationsError('Servizio prezzi non raggiungibile: controlla la connessione')
    } finally {
      guard.done()
      release()
    }
    await sleep(wait + Math.random() * 300)
    signal?.throwIfAborted()
  }
}

/** "IP Ripamonti" under the IP logo reads twice: keep "Ripamonti". */
function stripBrand(name, brand) {
  if (!brand || !name.toLowerCase().startsWith(brand.toLowerCase())) return name
  const rest = name.slice(brand.length).replace(/^[\s\-–·.,:]+/, '')
  return rest.length >= 3 ? rest : name
}

// Operator codes the registry uses as names: "8052", "56232 Milano", "PV 1234 - Lodi".
const CODE = /^(?:p\.?\s?v\.?|n\.?|nr\.?)?\s*\d{3,}(?:\s*[-–·.,:/]\s*|\s+|$)/i

/** The station's own name, or '' when it adds nothing to the brand shown next to it. */
export function stationName(raw, brand) {
  const name = stripBrand(tidyName(raw), brand).replace(CODE, '').trim()
  if (!name || name.toLowerCase() === brand.toLowerCase() || !/\p{L}{2}/u.test(name)) return ''
  return name
}

export function normalizeStation(raw) {
  const lat = Number(raw?.location?.lat)
  const lng = Number(raw?.location?.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat) < 1 && Math.abs(lng) < 1)) {
    return null
  }
  const fuels = []
  for (const fuel of raw.fuels ?? []) {
    const price = Number(fuel.price)
    if (!(price >= MIN_PRICE && price <= MAX_PRICE)) continue
    fuels.push({ id: fuel.fuelId, name: fuel.name, price, self: Boolean(fuel.isSelf) })
  }
  if (!fuels.length) return null
  const key = brandKey(raw.brand)
  const brand = brandLabel(raw.brand)
  return Object.freeze({
    id: raw.id,
    name: stationName(raw.name, brand),
    brand,
    brandKey: key,
    lat,
    lng,
    updated: Date.parse(raw.insertDate) || 0,
    fuels,
    prices: priceTable(fuels),
  })
}

/**
 * Every station inside a polygon of [lat, lng] vertices. The zone endpoint switches from
 * "circle around a point" to "inside this polygon" as soon as it receives three or more points.
 */
export async function stationsInPolygon(ring, { signal } = {}) {
  const points = ring.map(([lat, lng]) => ({ lat: +lat.toFixed(5), lng: +lng.toFixed(5) }))
  const data = await request(
    '/search/zone',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points, radius: 1 }),
    },
    { signal },
  )
  if (!data?.success) throw new StationsError('Risposta del servizio prezzi non valida')
  const results = data.results ?? []
  const placeholders = placeholderSpots(results)
  const out = []
  for (const raw of results) {
    if (nearPlaceholder(raw, placeholders)) continue
    const station = normalizeStation(raw)
    if (station) out.push(station)
  }
  return out
}

/**
 * Coordinates shared, to the last digit, by three or more stations are a placeholder the operator
 * filled in (one brand parks stations from other towns on its city office): showing them would put
 * the "cheapest" pump somewhere it is not. Pairs are left alone, they are usually the same site
 * registered twice (a truck lane, a second operator).
 */
function placeholderSpots(results) {
  const counts = new Map()
  for (const raw of results) {
    const { lat, lng } = raw?.location ?? {}
    const key = `${lat},${lng}`
    const spot = counts.get(key) ?? { lat, lng, count: 0 }
    spot.count++
    counts.set(key, spot)
  }
  return [...counts.values()].filter((spot) => spot.count >= 3)
}

const SAME = 5e-8 // degrees: half a centimetre, i.e. the same number as printed by the registry
const NUDGE = 0.02 // degrees: ~2 km

/**
 * On a placeholder, or a copy of it nudged along one axis: a station sharing the placeholder's
 * latitude to the last digit but a few hundred metres east was moved by hand, not surveyed.
 */
function nearPlaceholder(raw, spots) {
  const { lat, lng } = raw?.location ?? {}
  for (const spot of spots) {
    const dLat = Math.abs(lat - spot.lat)
    const dLng = Math.abs(lng - spot.lng)
    if ((dLat < SAME && dLng < NUDGE) || (dLng < SAME && dLat < NUDGE)) return true
  }
  return false
}

const DAYS = ['', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom', 'Festivi']
const hhmm = (value) => (value ? String(value).slice(0, 5) : '')

function describeDay(day) {
  if (day.flagChiusura) return 'Chiuso'
  if (day.flagH24) return '24 ore'
  if (day.flagOrarioContinuato) {
    const range = [hhmm(day.oraAperturaOrarioContinuato), hhmm(day.oraChiusuraOrarioContinuato)]
    return range.every(Boolean) ? range.join('–') : ''
  }
  const parts = []
  if (day.oraAperturaMattina && day.oraChiusuraMattina) {
    parts.push(`${hhmm(day.oraAperturaMattina)}–${hhmm(day.oraChiusuraMattina)}`)
  }
  if (day.oraAperturaPomeriggio && day.oraChiusuraPomeriggio) {
    parts.push(`${hhmm(day.oraAperturaPomeriggio)}–${hhmm(day.oraChiusuraPomeriggio)}`)
  }
  return parts.join(', ')
}

/**
 * Opening hours, or null when the operator never communicated them (the common case). Consecutive
 * days with the same hours collapse into one row: "Lun–Ven 7:00–19:30", or "Tutti i giorni".
 */
export function parseHours(days) {
  const rows = []
  for (const day of [...(days ?? [])].sort((a, b) => a.giornoSettimanaId - b.giornoSettimanaId)) {
    if (day.flagNonComunicato) continue
    const text = describeDay(day)
    const id = day.giornoSettimanaId
    if (!text || !DAYS[id]) continue
    const last = rows.at(-1)
    if (last && last.text === text && last.to === id - 1 && id <= 7) last.to = id
    else rows.push({ from: id, to: id, text })
  }
  if (!rows.length) return null
  if (rows.length <= 2 && rows[0].from === 1 && rows[0].to === 7) {
    const holidays = rows[1]
    if (!holidays || holidays.text === rows[0].text)
      return [{ day: 'Tutti i giorni', text: rows[0].text }]
  }
  return rows.map(({ from, to, text }) => ({
    day: from === to ? DAYS[from] : `${DAYS[from]}–${DAYS[to]}`,
    text,
  }))
}

/** "3397897236" → "339 789 7236"; landlines keep their prefix apart: "02 1234 5678". */
function formatPhone(value) {
  const digits = String(value ?? '').replace(/[^\d+]/g, '')
  if (/^3\d{9}$/.test(digits)) return digits.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3')
  if (/^0\d{5,10}$/.test(digits)) {
    const prefix = /^0[26]/.test(digits) ? 2 : 3
    return `${digits.slice(0, prefix)} ${digits.slice(prefix)}`
  }
  return String(value ?? '').trim()
}

const ROMAN = /^[IVXLCDM]+$/

/** "Via Ripamonti 567 - 20142 MILANO (mi)" → "Via Ripamonti 567 - 20142 Milano (MI)". */
export function tidyAddress(value) {
  return tidyName(value)
    .replace(/\p{Lu}{3,}/gu, (word) =>
      ROMAN.test(word) ? word : word[0] + word.slice(1).toLowerCase(),
    )
    .replace(/\((\p{L}{2})\)/gu, (_, code) => `(${code.toUpperCase()})`)
}

export async function stationDetail(id, { signal } = {}) {
  const data = await request(
    `/registry/servicearea/${encodeURIComponent(id)}`,
    {},
    { signal, retries: 1 },
  )
  const fuels = (data?.fuels ?? [])
    .map((fuel) => ({
      id: fuel.fuelId,
      name: fuel.name,
      price: Number(fuel.price),
      self: Boolean(fuel.isSelf),
      updated: Date.parse(fuel.validityDate ?? fuel.insertDate) || 0,
    }))
    .filter((fuel) => fuel.price >= MIN_PRICE && fuel.price <= MAX_PRICE)
  return {
    id: data?.id ?? id,
    address: tidyAddress(data?.address ?? ''),
    phone: formatPhone(data?.phoneNumber),
    website: String(data?.website ?? '').trim(),
    services: (data?.services ?? []).map((service) => service.description).filter(Boolean),
    hours: parseHours(data?.orariapertura),
    fuels,
    updated: fuels.reduce((latest, fuel) => Math.max(latest, fuel.updated), 0),
  }
}
