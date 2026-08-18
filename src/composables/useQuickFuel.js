import { computed, ref, watch } from 'vue'

export const QUICK_FUELS = [
  { id: 'benzina', label: 'Benzina', keys: ['benzina'] },
  { id: 'diesel', label: 'Diesel', keys: ['gasolio', 'diesel'] },
]

/**
 * Quick fuel shortcuts shown on top of the map, outside the panels.
 * Each shortcut resolves the canonical fuel name published by the API
 * (exact match first, then the first name containing the keyword) and
 * exposes the cheapest price currently loaded for it.
 */
export function useQuickFuel({ selectedFuel, uniqueFuelNames, stations, fuelMatchesMode }) {
  const lastCustomFuel = ref('')

  function resolveFuelName(keys) {
    const names = uniqueFuelNames.value
    for (const key of keys) {
      const exact = names.find((name) => String(name).trim().toLowerCase() === key)
      if (exact) return exact
    }
    for (const key of keys) {
      const partial = names.find((name) => String(name).toLowerCase().includes(key))
      if (partial) return partial
    }
    return ''
  }

  function cheapestPrice(fuelName) {
    if (!fuelName) return null
    let min = Infinity
    for (const station of stations.value) {
      for (const fuel of station.fuels ?? []) {
        if (fuel.name !== fuelName || !fuelMatchesMode(fuel)) continue
        const price = Number(fuel.price)
        if (Number.isFinite(price) && price < min) min = price
      }
    }
    return Number.isFinite(min) ? min : null
  }

  const quickFuelStates = computed(() => {
    const states = QUICK_FUELS.map((quickFuel) => {
      const name = resolveFuelName(quickFuel.keys)
      return { id: quickFuel.id, label: quickFuel.label, name, available: name !== '' }
    }).filter((state) => state.available)

    if (lastCustomFuel.value) {
      states.push({
        id: 'custom',
        label: lastCustomFuel.value,
        name: lastCustomFuel.value,
        available: true,
      })
    }

    states.push({ id: 'all', label: 'Tutti', name: '', available: true })

    return states.map((state) => ({
      ...state,
      price: cheapestPrice(state.name),
      active: selectedFuel.value === state.name,
    }))
  })

  const activeQuickFuel = computed(
    () => quickFuelStates.value.find((state) => state.active) ?? quickFuelStates.value.at(-1),
  )

  const showQuickFuel = computed(() => stations.value.length > 0)

  /** Cycles Benzina -> Diesel -> (fuel picked in the panel) -> Tutti. */
  function cycleQuickFuel() {
    const states = quickFuelStates.value
    if (states.length === 0) return
    const currentIndex = states.findIndex((state) => state.active)
    selectedFuel.value = states[(currentIndex + 1) % states.length].name
  }

  watch(selectedFuel, (name) => {
    if (!name) return
    const isPreset = QUICK_FUELS.some((quickFuel) => resolveFuelName(quickFuel.keys) === name)
    if (!isPreset) lastCustomFuel.value = name
  })

  return {
    quickFuelStates,
    activeQuickFuel,
    showQuickFuel,
    cycleQuickFuel,
  }
}
