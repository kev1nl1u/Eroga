import { reactive, watch } from 'vue'
import { DEFAULT_FUEL, FUEL_IDS } from '../lib/fuels'

const KEY = 'eroga:prefs'
export const DETOURS = [1, 2, 5, 10]

const defaults = () => ({
  fuel: DEFAULT_FUEL,
  service: 'self',
  theme: 'auto',
  detour: 2,
  sortArea: 'price',
  sortRoute: 'price',
  view: null,
  recents: [],
})

function load() {
  const base = defaults()
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!saved || typeof saved !== 'object') return base
    if (FUEL_IDS.has(saved.fuel)) base.fuel = saved.fuel
    if (saved.service === 'servito') base.service = 'servito'
    if (['light', 'dark'].includes(saved.theme)) base.theme = saved.theme
    if (DETOURS.includes(saved.detour)) base.detour = saved.detour
    if (saved.sortArea === 'distance') base.sortArea = 'distance'
    if (saved.sortRoute === 'trip') base.sortRoute = 'trip'
    if (Array.isArray(saved.view?.center) && Number.isFinite(saved.view.zoom))
      base.view = saved.view
    if (Array.isArray(saved.recents)) base.recents = saved.recents.slice(0, 5)
  } catch {
    // corrupted or blocked storage: defaults are fine
  }
  return base
}

let prefs = null

/** One shared, persisted preferences object for the whole app. */
export function usePrefs() {
  if (prefs) return prefs
  prefs = reactive(load())
  let timer = null
  watch(
    prefs,
    () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        try {
          localStorage.setItem(KEY, JSON.stringify(prefs))
        } catch {
          // private mode or quota: preferences just won't survive a reload
        }
      }, 300)
    },
    { deep: true },
  )
  return prefs
}

export function rememberPlace(place) {
  const list = usePrefs().recents.filter((item) => item.id !== place.id)
  list.unshift({
    id: place.id,
    title: place.title,
    detail: place.detail,
    lat: place.lat,
    lng: place.lng,
  })
  usePrefs().recents = list.slice(0, 5)
}
