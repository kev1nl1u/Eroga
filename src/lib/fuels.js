// MIMIT publishes ~100 fuel ids. Drivers think in a handful of categories, so every published fuel
// is folded into one of these; the station detail still lists the original names.

export const FUELS = [
  { id: 'benzina', label: 'Benzina' },
  { id: 'gasolio', label: 'Gasolio' },
  { id: 'gpl', label: 'GPL' },
  { id: 'metano', label: 'Metano' },
  { id: 'hvo', label: 'HVO' },
  { id: 'benzina-plus', label: 'Benzina+', title: 'Benzina premium (98-100 ottani)' },
  { id: 'gasolio-plus', label: 'Gasolio+', title: 'Gasolio premium' },
  { id: 'gnl', label: 'GNL', title: 'Gas naturale liquefatto' },
]

export const FUEL_IDS = new Set(FUELS.map((fuel) => fuel.id))
export const DEFAULT_FUEL = 'benzina'

const CORE = new Map([
  [1, 'benzina'],
  [2, 'gasolio'],
  [3, 'metano'],
  [4, 'gpl'],
  [323, 'metano'], // L-GNC: metano for cars, delivered liquefied
  [324, 'gnl'],
])

const HVO_RE = /hvo/i
const WINTER_DIESEL_RE = /artic|alpin|gelo|igloo/i
const DIESEL_RE = /diesel|gasolio/i

const categoryCache = new Map()

export function fuelCategory(fuelId, name) {
  const core = CORE.get(fuelId)
  if (core) return core
  const key = `${fuelId}|${name}`
  let category = categoryCache.get(key)
  if (category) return category
  const label = String(name ?? '')
  if (HVO_RE.test(label)) category = 'hvo'
  // Winter diesel is what mountain stations sell in place of plain gasolio.
  else if (WINTER_DIESEL_RE.test(label)) category = 'gasolio'
  else if (DIESEL_RE.test(label)) category = 'gasolio-plus'
  else category = 'benzina-plus'
  categoryCache.set(key, category)
  return category
}

export function fuelLabel(id) {
  return FUELS.find((fuel) => fuel.id === id)?.label ?? id
}

/**
 * Cheapest self and servito price per category, computed once per station.
 * @returns {Record<string, {self?: number, servito?: number}>}
 */
export function priceTable(fuels) {
  const table = {}
  for (const fuel of fuels) {
    const category = fuelCategory(fuel.id, fuel.name)
    const slot = (table[category] ??= {})
    const key = fuel.self ? 'self' : 'servito'
    if (slot[key] === undefined || fuel.price < slot[key]) slot[key] = fuel.price
  }
  return table
}

/**
 * The price a driver would pay. "self" means "do it yourself when you can": a station that only has
 * an attendant for that fuel (GPL and metano almost always) still counts, at its servito price.
 * "servito" means the driver wants service, so only servito prices count.
 * @returns {{price: number, served: boolean} | null}
 */
export function pickPrice(table, category, service) {
  const slot = table?.[category]
  if (!slot) return null
  if (service === 'servito') {
    return slot.servito === undefined ? null : { price: slot.servito, served: true }
  }
  if (slot.self !== undefined) return { price: slot.self, served: false }
  if (slot.servito !== undefined) return { price: slot.servito, served: true }
  return null
}

/** Categories a station sells, in the canonical order. */
export function categoriesOf(table) {
  return FUELS.filter((fuel) => table[fuel.id]).map((fuel) => fuel.id)
}
