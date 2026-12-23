// Shared by the app shell and the map chunk; kept apart from the palette and the pill renderer so
// the shell does not ship drawing code it never runs.

export const TIER_BEST = 0
export const TIER_LOW = 1
export const TIER_MID = 2
export const TIER_HIGH = 3

/** Image id encodes everything needed to draw it: price, tier, theme, focus. */
export function pillId(milli, tier, dark) {
  return `p|${milli}|${tier}|${dark ? 'd' : 'l'}`
}

export function isPillId(id) {
  return id.startsWith('p|')
}
