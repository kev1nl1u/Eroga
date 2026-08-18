import { ref, watch } from 'vue'

function initialPreference() {
  if (typeof window === 'undefined') return false
  const saved = window.localStorage.getItem('theme')
  if (saved === 'dark') return true
  if (saved === 'light') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/**
 * Tema chiaro/scuro persistito. `onChange` serve alla mappa per scambiare il
 * tile layer, che Leaflet non può derivare dalla classe sul documento.
 */
export function useTheme(onChange) {
  const isDarkTheme = ref(initialPreference())

  watch(
    isDarkTheme,
    (dark) => {
      localStorage.setItem('theme', dark ? 'dark' : 'light')
      document.documentElement.classList.toggle('theme-dark', dark)
      onChange?.(dark)
    },
    { immediate: true },
  )

  return { isDarkTheme }
}
