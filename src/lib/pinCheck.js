import { checkAddress } from './geocode'
import { stationDetail } from './stations'

// Some registry pins are simply wrong: "IP Ripamonti, Via Ripamonti 567" sits 8 km north of its
// own address, in a square with no pump. The cheapest stations on screen are checked against their
// registry address in the background; the verdict is kept for a month, keyed by the pin itself so a
// corrected registry entry is checked again.

const STORE = 'eroga:pins:v2'
const TTL = 30 * 24 * 3600 * 1000
const MAX_ENTRIES = 600
const MOVED_KM = 1

/** @type {Map<string, {moved: boolean, lat?: number, lng?: number, km?: number, exact?: boolean, t: number}>} */
const verdicts = new Map()
const listeners = new Set()
const queue = []
let running = false

try {
  const now = Date.now()
  for (const [key, verdict] of Object.entries(JSON.parse(localStorage.getItem(STORE) ?? '{}'))) {
    if (now - verdict.t < TTL) verdicts.set(key, verdict)
  }
} catch {
  // Private mode or a corrupt entry: start empty.
}

const keyOf = (station) => `${station.id}@${station.lat.toFixed(5)},${station.lng.toFixed(5)}`

function save() {
  try {
    const entries = [...verdicts].slice(-MAX_ENTRIES)
    localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Storage full or blocked: the verdicts still hold for this session.
  }
}

function record(station, check) {
  const verdict =
    check && check.km > MOVED_KM
      ? {
          moved: true,
          lat: check.lat,
          lng: check.lng,
          km: check.km,
          exact: check.exact,
          t: Date.now(),
        }
      : { moved: false, t: Date.now() }
  verdicts.set(keyOf(station), verdict)
  save()
  for (const listener of listeners) listener(station.id, verdict)
  return verdict
}

/** The stored verdict for a station's pin, or null when it was never checked. */
export function pinVerdict(station) {
  return verdicts.get(keyOf(station)) ?? null
}

export function onPinVerdict(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Checks a pin against an address already at hand (the detail sheet has it). */
export async function checkPin(station, address, { signal } = {}) {
  const known = pinVerdict(station)
  if (known) return known
  const check = await checkAddress(address, station, { signal })
  if (signal?.aborted) return null
  // No confident match is not evidence against the pin: remember it as fine.
  return record(station, check)
}

const idle = (fn) =>
  window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 5000 }) : setTimeout(fn, 400)

async function drain() {
  if (running) return
  running = true
  while (queue.length) {
    const station = queue.shift()
    if (pinVerdict(station)) continue
    try {
      const detail = await stationDetail(station.id)
      if (detail?.address) await checkPin(station, detail.address)
    } catch {
      // Network trouble: leave it unchecked, a later view will try again.
    }
    await new Promise((resolve) => idle(resolve))
  }
  running = false
}

/** Queues a background check of the given stations (the few that matter: the cheapest). */
export function verifyPins(stations) {
  for (const station of stations) {
    if (pinVerdict(station) || queue.some((queued) => queued.id === station.id)) continue
    queue.push(station)
  }
  // Only the latest view matters: drop what an earlier one queued and never reached.
  queue.splice(0, Math.max(0, queue.length - 6))
  if (queue.length) idle(drain)
}
